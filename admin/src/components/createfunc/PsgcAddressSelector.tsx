import { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  EMPTY_PSGC_ADDRESS_SELECTION,
  formatPsgcAddress,
  getPsgcMunicipalityLabel,
  getPsgcRegionLabel,
  selectPsgcBarangay,
  selectPsgcCity,
  selectPsgcIndependentCity,
  selectPsgcProvince,
  selectPsgcRegion,
  type PsgcAddressOption,
  type PsgcAddressSelection,
} from "./psgcAddressModel";

interface PsgcAddressSelectorProps {
  enabled: boolean;
  disabled?: boolean;
  onChange: (address: string) => void;
}

async function loadOptions(
  cache: Map<string, Promise<PsgcAddressOption[]>>,
  path: string,
): Promise<PsgcAddressOption[]> {
  const cached = cache.get(path);
  if (cached) {
    return cached;
  }

  const request = fetch(`/psgc/${path}`)
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`PSGC data request failed (${response.status}): ${path}`);
      }
      const data: unknown = await response.json();
      if (
        !Array.isArray(data) ||
        !data.every((item) =>
          item &&
          typeof item === "object" &&
          typeof item.code === "string" &&
          typeof item.name === "string"
        )
      ) {
        throw new Error(`PSGC data file has an invalid format: ${path}`);
      }
      return data as PsgcAddressOption[];
    })
    .catch((error: unknown) => {
      console.error("Could not load static PSGC data:", error);
      return [];
    });

  cache.set(path, request);
  return request;
}

export default function PsgcAddressSelector({
  enabled,
  disabled = false,
  onChange,
}: PsgcAddressSelectorProps) {
  const [regions, setRegions] = useState<PsgcAddressOption[]>([]);
  const [provinces, setProvinces] = useState<PsgcAddressOption[]>([]);
  const [cities, setCities] = useState<PsgcAddressOption[]>([]);
  const [barangays, setBarangays] = useState<PsgcAddressOption[]>([]);
  const [geography, setGeography] = useState<PsgcAddressSelection>(
    EMPTY_PSGC_ADDRESS_SELECTION,
  );
  const [addressDetails, setAddressDetails] = useState("");
  const [regionsLoaded, setRegionsLoaded] = useState(false);
  const [loadingProvinces, setLoadingProvinces] = useState(false);
  const [loadingCities, setLoadingCities] = useState(false);
  const [loadingBarangays, setLoadingBarangays] = useState(false);
  const requestId = useRef(0);
  const cache = useRef(new Map<string, Promise<PsgcAddressOption[]>>());
  const loadingRegions = enabled && !regionsLoaded;

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let cancelled = false;
    void loadOptions(cache.current, "regions.json")
      .then((items) => {
        if (!cancelled) {
          setRegions(items);
          setRegionsLoaded(true);
        }
      });

    return () => {
      cancelled = true;
      requestId.current += 1;
    };
  }, [enabled]);

  const publishAddress = (
    next: PsgcAddressSelection,
    details = addressDetails,
  ) => {
    onChange(formatPsgcAddress(next, details));
  };

  const handleRegionChange = async (code: string) => {
    const region = regions.find((item) => item.code === code) ?? null;
    const currentRequestId = ++requestId.current;
    setLoadingProvinces(false);
    setLoadingCities(false);
    setLoadingBarangays(false);
    const next = selectPsgcRegion(region);
    setGeography(next);
    setProvinces([]);
    setCities([]);
    setBarangays([]);
    setAddressDetails("");
    onChange("");

    if (!region) {
      return;
    }

    setLoadingProvinces(true);
    const nextProvinces = await loadOptions(
      cache.current,
      `provinces/${region.code}.json`,
    );
    if (requestId.current !== currentRequestId) return;
    setProvinces(nextProvinces);
    setGeography((current) => ({
      ...current,
      provinceRequired: nextProvinces.length > 0,
    }));

    if (nextProvinces.length === 0) {
      setLoadingCities(true);
      const nextCities = await loadOptions(
        cache.current,
        `cities/r-${region.code}.json`,
      );
      if (requestId.current === currentRequestId) {
        setCities(nextCities);
        setLoadingCities(false);
      }
    }
    if (requestId.current === currentRequestId) {
      setLoadingProvinces(false);
    }
  };

  const handleProvinceChange = async (code: string) => {
    const currentRequestId = ++requestId.current;
    setLoadingCities(false);
    setLoadingBarangays(false);
    const province = provinces.find((item) => item.code === code) ?? null;
    const next = selectPsgcProvince(geography, province);
    setGeography(next);
    setCities([]);
    setBarangays([]);
    setAddressDetails("");
    onChange("");

    if (!province || !geography.region) {
      return;
    }

    setLoadingCities(true);
    const nextCities = await loadOptions(
      cache.current,
      `cities/${province.code}.json`,
    );
    if (requestId.current === currentRequestId) {
      setCities(nextCities);
      setLoadingCities(false);
    }
  };

  const handleCityChange = async (code: string) => {
    const city = cities.find((item) => item.code === code) ?? null;
    const currentRequestId = ++requestId.current;
    setLoadingBarangays(false);
    const next = geography.province
      ? selectPsgcCity(geography, city)
      : selectPsgcIndependentCity(geography, city);
    setGeography(next);
    setBarangays([]);
    setAddressDetails("");
    onChange("");
    if (!city) return;

    setLoadingBarangays(true);
    const nextBarangays = await loadOptions(
      cache.current,
      `barangays/${city.code}.json`,
    );
    if (requestId.current === currentRequestId) {
      setBarangays(nextBarangays);
      setLoadingBarangays(false);
    }
  };

  const handleBarangayChange = (code: string) => {
    const barangay = barangays.find((item) => item.code === code) ?? null;
    const next = selectPsgcBarangay(geography, barangay);
    setGeography(next);
    setAddressDetails("");
    publishAddress(next, "");
  };

  const handleDetailsChange = (value: string) => {
    setAddressDetails(value);
    publishAddress(geography, value);
  };

  const selectClassName =
    "h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="account-address-region">Region</Label>
        <select
          id="account-address-region"
          className={selectClassName}
          value={geography.region?.code ?? ""}
          onChange={(event) => void handleRegionChange(event.target.value)}
          disabled={disabled || !enabled || loadingRegions}
          required
        >
          <option value="">
            {loadingRegions ? "Loading regions..." : "Select a region"}
          </option>
          {regions.map((region) => (
            <option key={region.code} value={region.code}>
              {getPsgcRegionLabel(region)}
            </option>
          ))}
        </select>
      </div>

      {geography.region && provinces.length > 0 && (
        <div className="space-y-1.5">
          <Label htmlFor="account-address-province">
            Province
          </Label>
          <select
            id="account-address-province"
            className={selectClassName}
            value={geography.province?.code ?? ""}
            onChange={(event) => void handleProvinceChange(event.target.value)}
            disabled={disabled || loadingProvinces}
          >
            <option value="">
              {loadingProvinces ? "Loading provinces..." : "Select a province"}
            </option>
            {provinces.map((province) => (
              <option key={province.code} value={province.code}>
                {province.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {geography.region && loadingProvinces && (
        <p className="text-xs text-muted-foreground" role="status">
          Loading provinces...
        </p>
      )}

      {geography.region && !loadingProvinces && !provinces.length && (
        <div className="space-y-1.5">
          <Label htmlFor="account-address-city">City / municipality</Label>
          <select
            id="account-address-city"
            className={selectClassName}
            value={geography.city?.code ?? ""}
            onChange={(event) => void handleCityChange(event.target.value)}
            disabled={disabled || loadingCities}
          >
            <option value="">
              {loadingCities ? "Loading cities and municipalities..." : "Select a city or municipality"}
            </option>
            {cities.map((city) => (
              <option key={city.code} value={city.code}>
                {getPsgcMunicipalityLabel(city)}
              </option>
            ))}
          </select>
        </div>
      )}

      {geography.province && (
        <div className="space-y-1.5">
          <Label htmlFor="account-address-city">City / municipality</Label>
          <select
            id="account-address-city"
            className={selectClassName}
            value={geography.city?.code ?? ""}
            onChange={(event) => void handleCityChange(event.target.value)}
            disabled={disabled || loadingCities}
          >
            <option value="">
              {loadingCities ? "Loading cities and municipalities..." : "Select a city or municipality"}
            </option>
            {cities.map((city) => (
              <option key={city.code} value={city.code}>
                {getPsgcMunicipalityLabel(city)}
              </option>
            ))}
          </select>
        </div>
      )}

      {geography.city && (
        <div className="space-y-1.5">
          <Label htmlFor="account-address-barangay">Barangay</Label>
          <select
            id="account-address-barangay"
            className={selectClassName}
            value={geography.barangay?.code ?? ""}
            onChange={(event) => handleBarangayChange(event.target.value)}
            disabled={disabled || loadingBarangays}
            required
          >
            <option value="">
              {loadingBarangays ? "Loading barangays..." : "Select a barangay"}
            </option>
            {barangays.map((barangay) => (
              <option key={barangay.code} value={barangay.code}>
                {barangay.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {geography.barangay && (
        <div className="space-y-1.5">
          <Label htmlFor="account-address-details">
            House number, street, subdivision, building, or other details
          </Label>
          <div className="relative">
            <MapPin
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="account-address-details"
              value={addressDetails}
              onChange={(event) => handleDetailsChange(event.target.value)}
              placeholder="Enter additional address details (optional)"
              className="pl-9"
              disabled={disabled}
              autoComplete="street-address"
            />
          </div>
        </div>
      )}
    </div>
  );
}
