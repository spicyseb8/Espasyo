export interface PsgcAddressOption {
  code: string;
  name: string;
}

export interface PsgcAddressSelection {
  region: PsgcAddressOption | null;
  province: PsgcAddressOption | null;
  city: PsgcAddressOption | null;
  barangay: PsgcAddressOption | null;
  provinceRequired: boolean;
}

export const EMPTY_PSGC_ADDRESS_SELECTION: PsgcAddressSelection = {
  region: null,
  province: null,
  city: null,
  barangay: null,
  provinceRequired: false,
};

export function selectPsgcRegion(
  region: PsgcAddressOption | null,
): PsgcAddressSelection {
  return {
    region,
    province: null,
    city: null,
    barangay: null,
    provinceRequired: false,
  };
}

export function selectPsgcProvince(
  selection: PsgcAddressSelection,
  province: PsgcAddressOption | null,
): PsgcAddressSelection {
  return {
    region: selection.region,
    province,
    city: null,
    barangay: null,
    provinceRequired: selection.provinceRequired,
  };
}

export function selectPsgcIndependentCity(
  selection: PsgcAddressSelection,
  city: PsgcAddressOption | null,
): PsgcAddressSelection {
  return {
    region: selection.region,
    province: null,
    city,
    barangay: null,
    provinceRequired: selection.provinceRequired,
  };
}

export function selectPsgcCity(
  selection: PsgcAddressSelection,
  city: PsgcAddressOption | null,
): PsgcAddressSelection {
  return {
    ...selection,
    city,
    barangay: null,
  };
}

export function selectPsgcBarangay(
  selection: PsgcAddressSelection,
  barangay: PsgcAddressOption | null,
): PsgcAddressSelection {
  return { ...selection, barangay };
}

export function getPsgcRegionLabel(region: PsgcAddressOption) {
  return region.name;
}

export function getPsgcMunicipalityLabel(city: PsgcAddressOption) {
  return city.name;
}

export function formatPsgcAddress(
  selection: PsgcAddressSelection,
  details = "",
) {
  if (
    !selection.region ||
    !selection.city ||
    !selection.barangay ||
    (selection.provinceRequired && !selection.province)
  ) {
    return "";
  }

  return [
    getPsgcRegionLabel(selection.region),
    selection.province?.name,
    getPsgcMunicipalityLabel(selection.city),
    selection.barangay.name,
    details.trim(),
  ].filter((part): part is string => Boolean(part?.trim())).join(", ");
}
