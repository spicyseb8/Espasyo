import { useEffect, useMemo, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { useLocation, useNavigate } from "react-router-dom";

import { auth } from "@/firebase/firebase";

import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from "@/components/ui/select";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow
} from "@/components/ui/table";

import {
    Search,
    FolderOpen,
    User,
    ArrowDownAZ,
    ArrowUpAZ,
    LayoutGrid,
    List
} from "lucide-react";

import {
    getAdminProject,
    getAdminProjects,
    type AdminProject
} from "../../../services/assets/projectService";
import {
    getUnverifiedManagedProjects
} from "../../../services/assets/projectLifecycle";

import ProjectDetailsModal from "./ProjectDetailsModal";


//==================================================
// SORT
//==================================================

type SortField =
    | "Project Name"
    | "Date Modified"
    | "Date Created"
    | "User";

type SortDirection = "asc" | "desc";

type ProjectView = "list" | "tiles";
type ProjectTab = "ongoing" | "submitted" | "approved" | "design";
type DesignFilter = "active" | "removed";

const SORT_FIELDS: {
    value: SortField;
    label: string;
}[] = [
    { value: "Project Name", label: "Project Name" },
    { value: "Date Modified", label: "Date modified" },
    { value: "Date Created", label: "Date created" },
    { value: "User", label: "User" }
];


//==================================================
// DATE
//==================================================

const DATE_FORMAT: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "long",
    day: "numeric"
};

export function formatProjectDate(value: unknown): string {

    if (!value) {
        return "Unknown";
    }

    if (
        typeof value === "object" &&
        value !== null &&
        "toDate" in value &&
        typeof (value as { toDate: unknown }).toDate === "function"
    ) {
        return (value as { toDate: () => Date })
            .toDate()
            .toLocaleDateString(undefined, DATE_FORMAT);
    }

    if (value instanceof Date) {
        return value.toLocaleDateString(undefined, DATE_FORMAT);
    }

    if (typeof value === "string") {
        const date = new Date(value);

        if (!Number.isNaN(date.getTime())) {
            return date.toLocaleDateString(undefined, DATE_FORMAT);
        }
    }

    return "Unknown";
}


//==================================================
// PROJECT TIME
//==================================================

function getProjectTime(value: unknown): number {

    if (!value) {
        return 0;
    }

    if (
        typeof value === "object" &&
        value !== null &&
        "toMillis" in value &&
        typeof (value as { toMillis: unknown }).toMillis === "function"
    ) {
        return (value as { toMillis: () => number }).toMillis();
    }

    if (value instanceof Date) {
        return value.getTime();
    }

    if (typeof value === "string") {
        const date = new Date(value);

        if (!Number.isNaN(date.getTime())) {
            return date.getTime();
        }
    }

    return 0;
}


//==================================================
// COST
//==================================================

export function formatCost(project: AdminProject): string {
    const cost = project.workflowType === "admin-managed"
        ? project.estimatedCost ?? project.totalCost
        : project.totalCost ?? project.estimatedCost;

    if (typeof cost !== "number" || !Number.isFinite(cost)) {
        return "Not available";
    }

    return new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: "PHP",
        maximumFractionDigits: 2
    }).format(cost);
}


//==================================================
// PREVIEW
//==================================================
//
// Shows project.thumbnailUrl when available,
// otherwise falls back to the folder icon.
//
//==================================================

function ProjectPreview({
    project,
    className,
    iconSize
}: {
    project: AdminProject;
    className: string;
    iconSize: number;
}) {

    return (
        <div
            className={`flex shrink-0 items-center justify-center overflow-hidden border border-border/60 bg-muted/40 ${className}`}
        >
            {project.thumbnailUrl ? (
                <img
                    src={project.thumbnailUrl}
                    alt={`${project.projectName} preview`}
                    loading="lazy"
                    className="h-full w-full object-cover"
                />
            ) : (
                <FolderOpen
                    size={iconSize}
                    className="text-muted-foreground"
                />
            )}
        </div>
    );
}


//==================================================
// PROJECT MANAGEMENT
//==================================================

export default function ProjectManagement() {

    const navigate = useNavigate();
    const location = useLocation();

    const [projects, setProjects] = useState<AdminProject[]>([]);
    const [unverifiedProjects, setUnverifiedProjects] = useState<AdminProject[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [search, setSearch] = useState("");

    const [sortField, setSortField] = useState<SortField>("Date Modified");
    const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
    const [projectView, setProjectView] = useState<ProjectView>("tiles");
    const [activeTab, setActiveTab] = useState<ProjectTab>("ongoing");
    const [designFilter, setDesignFilter] = useState<DesignFilter>("active");

    const [selectedProject, setSelectedProject] =
        useState<AdminProject | null>(null);
    const [selectedVariant, setSelectedVariant] = useState<"project" | "design">("project");


    //==================================================
    // LOAD ALL PROJECTS
    //==================================================

    useEffect(() => {

        let cancelled = false;

        const unsubscribe = onAuthStateChanged(auth, async user => {

            if (!user) {
                if (!cancelled) {
                    setProjects([]);
                    setUnverifiedProjects([]);
                    setError("Please log in to view projects.");
                    setLoading(false);
                }
                return;
            }

            try {
                if (!cancelled) {
                    setLoading(true);
                    setError("");
                }

                // Admin project list: returns ALL projects.
                const loadedProjects = await getAdminProjects();

                if (!cancelled) {
                    setProjects(loadedProjects.filter(project =>
                        project.lifecycleStatus !== "unverified"
                    ));
                    setUnverifiedProjects(getUnverifiedManagedProjects(loadedProjects));
                }

            } catch (loadError) {

                console.error("Failed to load projects:", loadError);

                if (!cancelled) {
                    const firebaseError = loadError as { code?: string };

                    setError(
                        firebaseError.code
                            ? `Failed to load projects: ${firebaseError.code}`
                            : "Failed to load projects."
                    );
                }

            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        });

        return () => {
            cancelled = true;
            unsubscribe();
        };

    }, []);

    const openProjectId = typeof location.state?.openProjectId === "string"
        ? location.state.openProjectId
        : "";

    useEffect(() => {
        if (!openProjectId || loading) return;
        const project = projects.find(item => item.projectId === openProjectId);
        if (project) {
            void getAdminProject(project.projectId)
                .then(latestProject => {
                    setSelectedVariant("project");
                    setSelectedProject(latestProject);
                })
                .catch(loadError => {
                    console.error("Failed to refresh project from notification:", loadError);
                    setSelectedVariant("project");
                    setSelectedProject(project);
                });
        }
        navigate(`${location.pathname}${location.search}`, {
            replace: true,
            state: null
        });
    }, [openProjectId, loading, projects, navigate, location.pathname, location.search]);

    //==================================================
    // FILTER + SORT
    //==================================================

    const filteredProjects = useMemo(() => {

        const value = search.trim().toLowerCase();

        const statusProjects = projects.filter(project => {
            const status = project.projectStatus ??
                (project.lifecycleStatus === "legacy" ? "ongoing" : "available");
            if (activeTab === "design") {
                return status === "approved" &&
                    project.publicConsent === true &&
                    (designFilter === "removed"
                        ? Boolean(project.removedAt)
                        : !project.removedAt);
            }
            if (activeTab === "submitted") return status === "submitted";
            if (activeTab === "approved") return status === "approved";
            return ["available", "ongoing", "revision-requested"].includes(status) ||
                project.lifecycleStatus === "legacy";
        });
        const base = !value
            ? statusProjects
            : statusProjects.filter(
                project =>
                    project.projectName.toLowerCase().includes(value) ||
                    (activeTab === "design" &&
                        (project.designName ?? "").toLowerCase().includes(value)) ||
                    (project.ownerName ?? "").toLowerCase().includes(value) ||
                    project.ownerId.toLowerCase().includes(value) ||
                    project.projectId.toLowerCase().includes(value)
            );

        const sorted = [...base];

        sorted.sort((a, b) => {
            let comparison: number;

            if (sortField === "Project Name") {
                const firstName = activeTab === "design" ? a.designName ?? a.projectName : a.projectName;
                const secondName = activeTab === "design" ? b.designName ?? b.projectName : b.projectName;
                comparison = firstName.localeCompare(secondName);
            } else if (sortField === "Date Modified") {
                comparison = getProjectTime(a.updatedAt) - getProjectTime(b.updatedAt);
            } else if (sortField === "Date Created") {
                comparison = getProjectTime(a.createdAt) - getProjectTime(b.createdAt);
            } else {
                comparison = (a.ownerName ?? "Unknown User").localeCompare(
                    b.ownerName ?? "Unknown User"
                );
            }

            if (comparison === 0) {
                comparison = a.projectId.localeCompare(b.projectId);
            }

            return sortDirection === "asc" ? comparison : -comparison;
        });

        return sorted;

    }, [projects, search, sortField, sortDirection, activeTab, designFilter]);


    function handleReviewClientDesign(project: AdminProject, snapshot?: "submitted" | "approved") {
        setSelectedProject(null);
        setSelectedVariant("project");
        navigate(`/projects/view/${project.projectId}${snapshot ? `?snapshot=${snapshot}` : ""}`);
    }

    function openProject(project: AdminProject) {
        setSelectedVariant(activeTab === "design" ? "design" : "project");
        setSelectedProject(project);
    }


    //==================================================
    // RENDER
    //==================================================

    return (

        <div className="w-full">

            <Card className="border-border/60 shadow-none">

                <CardHeader className="border-b border-border/60">

                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">

                        <div>
                            <CardTitle className="text-base">
                                Project Management
                            </CardTitle>

                            <CardDescription>
                                Manage assigned designs, submissions, revisions, and approvals.
                            </CardDescription>
                        </div>

                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                            <div className="relative w-full sm:w-64">
                                <Search
                                    size={16}
                                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                                />

                                <Input
                                    value={search}
                                    onChange={event => setSearch(event.target.value)}
                                    placeholder="Search projects..."
                                    className="border-border/60 pl-9"
                                />
                            </div>

                            <div className="flex items-center gap-2">

                                <Select
                                    value={sortField}
                                    onValueChange={value => setSortField(value as SortField)}
                                >
                                    <SelectTrigger className="w-full border-border/60 sm:w-56">
                                        <SelectValue placeholder="Sort by" />
                                    </SelectTrigger>

                                    <SelectContent>
                                        {SORT_FIELDS.map(option => (
                                            <SelectItem
                                                key={option.value}
                                                value={option.value}
                                            >
                                                {option.label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>

                                <button
                                    type="button"
                                    onClick={() =>
                                        setSortDirection(current =>
                                            current === "asc" ? "desc" : "asc"
                                        )
                                    }
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-muted"
                                    title={sortDirection === "asc" ? "Ascending" : "Descending"}
                                    aria-label={`Sort ${sortDirection === "asc" ? "ascending" : "descending"}`}
                                >
                                    {sortDirection === "asc"
                                        ? <ArrowUpAZ size={16} />
                                        : <ArrowDownAZ size={16} />}
                                </button>

                                <div
                                    className="flex items-center rounded-md border border-border/60 bg-background p-0.5"
                                    role="group"
                                    aria-label="Project view"
                                >
                                    <button
                                        type="button"
                                        onClick={() => setProjectView("list")}
                                        className={`inline-flex h-8 w-8 items-center justify-center rounded-sm ${projectView === "list" ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60"}`}
                                        title="List view"
                                        aria-label="List view"
                                        aria-pressed={projectView === "list"}
                                    >
                                        <List size={16} />
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setProjectView("tiles")}
                                        className={`inline-flex h-8 w-8 items-center justify-center rounded-sm ${projectView === "tiles" ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60"}`}
                                        title="Tiles view"
                                        aria-label="Tiles view"
                                        aria-pressed={projectView === "tiles"}
                                    >
                                        <LayoutGrid size={16} />
                                    </button>
                                </div>

                            </div>

                        </div>

                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-border/60">
                    <div className="flex gap-1" role="tablist" aria-label="Project lifecycle">
                        {([
                            ["ongoing", "Ongoing Projects"],
                            ["submitted", "Submitted Projects"],
                            ["approved", "Approved Projects"],
                            ["design", "Design Projects"]
                        ] as const).map(([tab, label]) => (
                            <button
                                key={tab}
                                type="button"
                                role="tab"
                                aria-selected={activeTab === tab}
                                className={`border-b-2 px-3 py-2 text-sm ${activeTab === tab ? "border-primary font-medium" : "border-transparent text-muted-foreground"}`}
                                onClick={() => setActiveTab(tab)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    {activeTab === "design" && (
                        <div
                            className="mb-1 inline-flex items-center rounded-md border border-border/60 bg-background p-0.5"
                            role="group"
                            aria-label="Design project status"
                        >
                            {([
                                ["active", "Active"],
                                ["removed", "Removed"]
                            ] as const).map(([filter, label]) => (
                                <button
                                    key={filter}
                                    type="button"
                                    aria-pressed={designFilter === filter}
                                    onClick={() => setDesignFilter(filter)}
                                    className={`rounded px-2.5 py-1 text-xs ${designFilter === filter ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60"}`}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                    )}
                    </div>

                </CardHeader>


                <CardContent className="p-0">
                    {!loading && !error && unverifiedProjects.length > 0 && (
                        <div className="mx-4 mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                            <p className="font-medium">
                                {unverifiedProjects.length} project(s) could not be classified and are excluded from lifecycle tabs.
                            </p>
                            <ul className="mt-1 list-inside list-disc">
                                {unverifiedProjects.map(project => (
                                    <li key={project.projectId}>
                                        {project.projectName} ({project.projectId}) — {project.lifecycleError || "Project assignment or publication metadata could not be verified."}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {/* LOADING */}
                    {loading && (
                        <div className="flex min-h-64 items-center justify-center">
                            <p className="text-sm text-muted-foreground">
                                Loading projects...
                            </p>
                        </div>
                    )}


                    {/* ERROR */}
                    {!loading && error && (
                        <div className="flex min-h-64 items-center justify-center p-6">
                            <div className="text-center">
                                <p className="text-sm font-medium">
                                    Unable to load projects
                                </p>

                                <p className="mt-1 text-xs text-muted-foreground">
                                    {error}
                                </p>
                            </div>
                        </div>
                    )}


                    {/* EMPTY */}
                    {!loading && !error && filteredProjects.length === 0 && (
                        <div className="flex min-h-64 flex-col items-center justify-center gap-3">
                            <div className="rounded-full bg-muted p-3">
                                <FolderOpen
                                    size={24}
                                    className="text-muted-foreground"
                                />
                            </div>

                            <div className="text-center">
                                <p className="text-sm font-medium">
                                    {activeTab === "design"
                                        ? designFilter === "removed"
                                            ? "No removed design projects."
                                            : "No design projects yet. Approved projects with public sharing consent appear here."
                                        : activeTab === "submitted"
                                        ? "No projects are waiting for review."
                                        : activeTab === "approved"
                                            ? "No projects have been approved yet."
                                            : "There are no ongoing projects yet."}
                                </p>

                                {(search || activeTab !== "design") && <p className="mt-1 text-xs text-muted-foreground">
                                    {search
                                        ? "Try a different search."
                                        : "There are no saved projects yet."}
                                </p>}
                            </div>
                        </div>
                    )}


                    {/* LIST */}
                    {!loading &&
                        !error &&
                        filteredProjects.length > 0 &&
                        projectView === "list" && (

                        <div className="overflow-x-auto">

                            <Table>

                                <TableHeader>
                                    <TableRow className="border-border/60 hover:bg-transparent">
                                        <TableHead>{activeTab === "design" ? "Design Project" : "Project"}</TableHead>
                                        <TableHead>Owner</TableHead>
                                        <TableHead>Created</TableHead>
                                        <TableHead>Last Updated</TableHead>
                                        <TableHead>Estimated Cost</TableHead>
                                        <TableHead>{activeTab === "design" ? "Visibility" : "Status"}</TableHead>
                                    </TableRow>
                                </TableHeader>

                                <TableBody>
                                    {filteredProjects.map(project => (

                                        <TableRow
                                            key={project.projectId}
                                            className="cursor-pointer border-border/60 hover:bg-muted/30"
                                            onClick={() => openProject(project)}
                                        >

                                            <TableCell>
                                                <div className="flex items-center gap-3">

                                                    <ProjectPreview
                                                        project={project}
                                                        iconSize={19}
                                                        className="h-14 w-20 rounded-md"
                                                    />

                                                    <div className="min-w-0">
                                                        <p className="truncate font-medium">
                                                            {activeTab === "design"
                                                                ? project.designName ?? "Design Inspiration"
                                                                : project.projectName}
                                                        </p>
                                                        {activeTab === "design" ? (
                                                            <>
                                                                <p className="truncate text-xs text-muted-foreground">
                                                                    {project.projectName}
                                                                </p>
                                                                <p className="truncate text-[11px] text-muted-foreground/75">
                                                                    ID: {project.projectId}
                                                                </p>
                                                            </>
                                                        ) : (
                                                            <p className="truncate text-xs text-muted-foreground">
                                                                ID: {project.projectId}
                                                            </p>
                                                        )}
                                                    </div>

                                                </div>
                                            </TableCell>

                                            <TableCell>
                                                <div className="flex items-center gap-2">
                                                    <User
                                                        size={14}
                                                        className="text-muted-foreground"
                                                    />

                                                    <span className="max-w-40 truncate text-sm">
                                                        {project.ownerName || "Unknown User"}
                                                    </span>
                                                </div>
                                            </TableCell>

                                            <TableCell>
                                                <span className="text-sm text-muted-foreground">
                                                    {formatProjectDate(project.createdAt)}
                                                </span>
                                            </TableCell>

                                            <TableCell>
                                                <span className="text-sm text-muted-foreground">
                                                    {formatProjectDate(project.updatedAt)}
                                                </span>
                                            </TableCell>

                                            <TableCell>
                                                <span className="text-sm font-medium">
                                                    {formatCost(project)}
                                                </span>
                                            </TableCell>

                                            <TableCell>
                                                <Badge variant="outline">
                                                    {activeTab === "design"
                                                        ? designFilter === "removed"
                                                            ? "Removed"
                                                            : project.isPublic ? "Public" : "Private"
                                                        : getProjectDisplayStatus(project)}
                                                </Badge>
                                            </TableCell>

                                        </TableRow>

                                    ))}
                                </TableBody>

                            </Table>

                        </div>
                    )}


                    {/* TILES */}
                    {!loading &&
                        !error &&
                        filteredProjects.length > 0 &&
                        projectView === "tiles" && (

                        <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3">
                            {filteredProjects.map(project => (
                                <button
                                    key={project.projectId}
                                    type="button"
                                    onClick={() => openProject(project)}
                                    className="w-full text-left"
                                >
                                    <Card className="h-full overflow-hidden border-border/60 shadow-none transition-colors hover:bg-muted/20">

                                        <ProjectPreview
                                            project={project}
                                            iconSize={28}
                                            className="aspect-video w-full rounded-none border-0 border-b"
                                        />

                                        <CardHeader className="pb-3">
                                            <div className="min-w-0">
                                                <CardTitle className="truncate text-sm">
                                                    {activeTab === "design"
                                                        ? project.designName ?? "Design Inspiration"
                                                        : project.projectName}
                                                </CardTitle>

                                                <CardDescription className="mt-1 truncate text-xs">
                                                    {activeTab === "design"
                                                        ? project.projectName
                                                        : project.projectId}
                                                </CardDescription>
                                            </div>
                                        </CardHeader>

                                        <CardContent className="space-y-3 pt-0">
                                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                                <User size={14} />
                                                <span className="truncate">
                                                    {project.ownerName || "Unknown User"}
                                                </span>
                                            </div>

                                            <div className="flex items-center justify-between gap-3 text-xs">
                                                <span className="text-muted-foreground">
                                                    Date modified
                                                </span>
                                                <span className="truncate text-right">
                                                    {formatProjectDate(project.updatedAt)}
                                                </span>
                                            </div>

                                            <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-3">
                                                <span className="text-xs text-muted-foreground">
                                                    {formatCost(project)}
                                                </span>
                                                <Badge variant="outline">
                                                    {activeTab === "design"
                                                        ? designFilter === "removed"
                                                            ? "Removed"
                                                            : project.isPublic ? "Public" : "Private"
                                                        : getProjectDisplayStatus(project)}
                                                </Badge>
                                            </div>
                                        </CardContent>

                                    </Card>
                                </button>
                            ))}
                        </div>
                    )}

                </CardContent>

            </Card>


            {/* PROJECT DETAILS MODAL */}
            <ProjectDetailsModal
                project={selectedProject}
                variant={selectedVariant}
                onOpenChange={open => {
                    if (!open) {
                        setSelectedProject(null);
                        setSelectedVariant("project");
                    }
                }}
                onReviewClientDesign={handleReviewClientDesign}
                onProjectReviewed={(projectId, status, designName) => {
                    setProjects(current => current.map(project =>
                        project.projectId === projectId
                            ? {
                                ...project,
                                projectStatus: status as AdminProject["projectStatus"],
                                lifecycleStatus: status as AdminProject["lifecycleStatus"],
                                isPublic: false,
                                ...(designName ? { designName, removedAt: null } : {})
                            }
                            : project
                    ));
                    setSelectedProject(current => current?.projectId === projectId
                        ? {
                            ...current,
                            projectStatus: status as AdminProject["projectStatus"],
                            isPublic: false,
                            ...(designName ? { designName, removedAt: null } : {})
                        }
                        : current);
                }}
                onPublicVisibilityChanged={(projectId, isPublic) => {
                    setProjects(current => current.map(project =>
                        project.projectId === projectId
                            ? { ...project, isPublic }
                            : project
                    ));
                    setSelectedProject(current => current?.projectId === projectId
                        ? { ...current, isPublic }
                        : current);
                }}
                onDesignNameChanged={(projectId, designName) => {
                    setProjects(current => current.map(project =>
                        project.projectId === projectId ? { ...project, designName } : project
                    ));
                    setSelectedProject(current => current?.projectId === projectId
                        ? { ...current, designName }
                        : current);
                }}
                onDesignRemoved={(projectId, designName, removedAt) => {
                    setProjects(current => current.map(project =>
                        project.projectId === projectId
                            ? { ...project, designName, removedAt }
                            : project
                    ));
                    setSelectedProject(current => current?.projectId === projectId
                        ? { ...current, designName, removedAt }
                        : current);
                }}
                onDesignRestored={(projectId, designName) => {
                    setProjects(current => current.map(project =>
                        project.projectId === projectId
                            ? { ...project, designName, removedAt: null }
                            : project
                    ));
                    setSelectedProject(current => current?.projectId === projectId
                        ? { ...current, designName, removedAt: null }
                        : current);
                }}
                onDeadlineSaved={(projectId, deadline) => {
                    setProjects(current =>
                        current.map(project =>
                            project.projectId === projectId
                                ? {
                                    ...project,
                                    deadline,
                                    deadlineExtensionRequest:
                                        project.deadlineExtensionRequest?.status === "pending"
                                            ? { ...project.deadlineExtensionRequest, status: "handled" }
                                            : project.deadlineExtensionRequest
                                }
                                : project
                        )
                    );

                    setSelectedProject(current =>
                        current?.projectId === projectId
                            ? {
                                ...current,
                                deadline,
                                deadlineExtensionRequest:
                                    current.deadlineExtensionRequest?.status === "pending"
                                        ? { ...current.deadlineExtensionRequest, status: "handled" }
                                        : current.deadlineExtensionRequest
                            }
                            : current
                    );
                }}
            />

        </div>

    );

}

function getProjectDisplayStatus(project: AdminProject): string {
    const status = project.projectStatus ??
        (project.lifecycleStatus === "legacy" ? "legacy" : "available");
    if (["approved", "submitted"].includes(status)) {
        return status.replaceAll("-", " ");
    }
    if (project.deadline) {
        const parts = new Intl.DateTimeFormat("en-US", {
            timeZone: "Asia/Manila",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
        }).formatToParts(new Date());
        const today = `${parts.find(part => part.type === "year")?.value}-${parts.find(part => part.type === "month")?.value}-${parts.find(part => part.type === "day")?.value}`;
        const revisionLabel = status === "revision-requested"
            ? " · revision requested"
            : "";
        const deadlineDate = project.deadline.slice(0, 10);
        if (deadlineDate < today) return `overdue${revisionLabel}`;
        const days = Math.ceil(
            (new Date(project.deadline.length > 10
                ? `${project.deadline}:00+08:00`
                : `${project.deadline}T23:59:59+08:00`).getTime() - Date.now()) /
            86_400_000
        );
        if (days <= 3) return `due soon${revisionLabel}`;
    }
    return status === "available" ? "assigned" : status.replaceAll("-", " ");
}