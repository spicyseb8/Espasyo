import { useEffect, useState } from "react";

import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle
} from "@/components/ui/dialog";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";

import {
    FolderOpen,
    Download,
    Save,
    Eye,
    ChevronDown,
    RotateCcw,
    Trash2
} from "lucide-react";

import type { AdminProject } from "../../../services/assets/projectService";

import {
    formatCost,
    formatProjectDate
} from "./ProjectManagement";

import {
    getAdminProject,
    getAdminProjectActivity,
    getTomorrowLocalDateTime,
    getTodayLocalDate,
    isValidProjectDeadline,
    normalizeProjectDeadlineForInput,
    removeAdminDesignProject,
    renameAdminDesignProject,
    restoreAdminDesignProject,
    reviewAdminProject,
    setAdminProjectPublicVisibility,
    updateProjectDeadline
} from "../../../services/assets/projectService";

import { downloadAdminCostBreakdownPDF } from "../../project-loader/engine/cost/AdminCostBreakdownPDF";
import { loadAdminManagedProjectForReview } from "@/services/assets/managedInteriorReview";

type Activity = Awaited<ReturnType<typeof getAdminProjectActivity>>;

interface ProjectDetailsModalProps {
    project: AdminProject | null;
    variant?: "project" | "design";
    onOpenChange: (open: boolean) => void;
    onReviewClientDesign: (project: AdminProject, snapshot?: "submitted" | "approved") => void;
    onProjectReviewed?: (projectId: string, status: string, designName?: string) => void;
    onPublicVisibilityChanged?: (projectId: string, isPublic: boolean) => void;
    onDeadlineSaved?: (projectId: string, deadline: string) => void;
    onDesignNameChanged?: (projectId: string, designName: string) => void;
    onDesignRemoved?: (projectId: string, designName: string, removedAt: string) => void;
    onDesignRestored?: (projectId: string, designName: string) => void;
}

export default function ProjectDetailsModal({
    project,
    onOpenChange,
    variant = "project",
    ...rest
}: ProjectDetailsModalProps) {
    return (
        <Dialog open={project !== null} onOpenChange={onOpenChange}>
            <DialogContent className="flex h-[85vh] max-h-[85vh] w-[95vw] max-w-[1100px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1100px]">
                <DialogTitle className="sr-only">
                    {project?.projectName ?? "Project details"}
                </DialogTitle>
                <DialogDescription className="sr-only">
                    Project preview, review actions, deadline and activity.
                </DialogDescription>

                {/* Keyed by project so all local state resets when a different project opens */}
                {project && (
                    <ModalBody
                        key={project.projectId}
                        project={project}
                        variant={variant}
                        onClose={() => onOpenChange(false)}
                        {...rest}
                    />
                )}
            </DialogContent>
        </Dialog>
    );
}

function ModalBody({
    project,
    variant,
    onClose,
    onReviewClientDesign,
    onProjectReviewed,
    onPublicVisibilityChanged,
    onDeadlineSaved,
    onDesignNameChanged,
    onDesignRemoved,
    onDesignRestored
}: Omit<ProjectDetailsModalProps, "project" | "onOpenChange"> & {
    project: AdminProject;
    onClose: () => void;
}) {
    const status = project.projectStatus ?? "ongoing";
    const isSubmitted = status === "submitted";
    const isApproved = status === "approved";
    const isAdminManaged = project.workflowType === "admin-managed";
    const consentGranted = project.publicConsent === true;
    const isPublic = project.isPublic === true;
    const isDesignVariant = variant === "design";
    const isRemoved = Boolean(project.removedAt);

    // ---- Preview ----
    const [imgError, setImgError] = useState(false);
    const hasThumbnail = Boolean(project.thumbnailUrl?.trim()) && !imgError;

    // ---- Cost PDF ----
    const [generatingPdf, setGeneratingPdf] = useState(false);
    const [pdfError, setPdfError] = useState("");

    // ---- Deadline ----
    const [editingDeadline, setEditingDeadline] = useState(false);
    const [deadline, setDeadline] = useState(normalizeProjectDeadlineForInput(project.deadline));
    const [deadlineReason, setDeadlineReason] = useState("");
    const [savingDeadline, setSavingDeadline] = useState(false);
    const [deadlineError, setDeadlineError] = useState("");
    const [deadlineSaved, setDeadlineSaved] = useState(false);

    // ---- Review ----
    const [reviewReason, setReviewReason] = useState("");
    const [reviewError, setReviewError] = useState("");
    const [reviewing, setReviewing] = useState(false);
    const [designName, setDesignName] = useState(project.designName ?? "");
    const [savingDesignName, setSavingDesignName] = useState(false);
    const [designNameError, setDesignNameError] = useState("");
    const [removalOpen, setRemovalOpen] = useState(false);
    const [savingDesignState, setSavingDesignState] = useState(false);

    // ---- Public visibility ----
    const [savingVisibility, setSavingVisibility] = useState(false);
    const [visibilityError, setVisibilityError] = useState("");

    // ---- Activity ----
    const [activities, setActivities] = useState<Activity>([]);
    const [activityError, setActivityError] = useState("");

    useEffect(() => {
        if (isDesignVariant) return;
        let active = true;
        getAdminProjectActivity(project.projectId)
            .then(result => { if (active) setActivities(result); })
            .catch(error => {
                console.error("Failed to load project activity:", error);
                if (active) setActivityError("Activity could not be loaded.");
            });
        return () => { active = false; };
    }, [project.projectId, isDesignVariant]);

    async function refreshActivity() {
        if (isDesignVariant) return;
        try {
            setActivities(await getAdminProjectActivity(project.projectId));
            setActivityError("");
        } catch (error) {
            console.error("Project changed, but activity could not be refreshed:", error);
            setActivityError("Activity could not be refreshed.");
        }
    }

    async function handleDownloadPdf() {
        if (generatingPdf) return;
        setGeneratingPdf(true);
        setPdfError("");
        try {
            let projectData: unknown;
            if (isAdminManaged) {
                const latest = await getAdminProject(project.projectId);
                const reviewSnapshotType = latest.projectStatus === "approved"
                    ? "approved"
                    : latest.projectStatus === "submitted" ||
                        latest.projectStatus === "revision-requested"
                        ? "submitted"
                        : "latest-saved";
                projectData = await loadAdminManagedProjectForReview({
                    ...latest,
                    reviewSnapshotType
                });
            } else {
                if (!project.jsonUrl?.trim()) {
                    throw new Error("This project does not have a valid JSON download URL.");
                }
                const response = await fetch(project.jsonUrl.trim(), { method: "GET", cache: "no-store" });
                if (!response.ok) {
                    throw new Error(`Failed to download project data (HTTP ${response.status}).`);
                }
                projectData = await response.json();
            }
            await downloadAdminCostBreakdownPDF(projectData, project.projectName, project.projectId);
        } catch (error) {
            console.error("Failed to generate admin cost breakdown PDF:", error);
            setPdfError(error instanceof Error ? error.message : "Failed to generate the cost breakdown PDF.");
        } finally {
            setGeneratingPdf(false);
        }
    }

    async function handleSaveDeadline() {
        if (savingDeadline) return;
        setDeadlineError("");
        setDeadlineSaved(false);

        // Recheck the local date at save time, not only in the picker.
        if (!isValidProjectDeadline(deadline) || deadline.slice(0, 10) <= getTodayLocalDate()) {
            setDeadlineError("Choose a deadline after today. Deadlines cannot be cleared.");
            return;
        }

        setSavingDeadline(true);
        try {
            await updateProjectDeadline(project.projectId, deadline, deadlineReason.trim());
            onDeadlineSaved?.(project.projectId, deadline);
            setDeadlineReason("");
            setEditingDeadline(false);
            setDeadlineSaved(true);
            try {
                setActivities(await getAdminProjectActivity(project.projectId));
            } catch (activityErr) {
                console.error("Deadline saved, but activity could not be refreshed:", activityErr);
            }
        } catch (error) {
            console.error("Failed to save project deadline:", error);
            setDeadlineError(error instanceof Error ? error.message : "Failed to save the deadline. Please try again.");
        } finally {
            setSavingDeadline(false);
        }
    }

    async function handleReview(action: "approve" | "request-revision") {
        if (reviewing) return;
        if (
            action === "approve" &&
            !window.confirm("Approve this submitted design as a reference for professional development? This does not authorize construction.")
        ) return;

        setReviewing(true);
        setReviewError("");
        try {
            const result = await reviewAdminProject(
                project.projectId,
                action,
                reviewReason.trim(),
                action === "approve" && consentGranted ? designName : undefined,
            );
            onProjectReviewed?.(
                project.projectId,
                action === "approve" ? "approved" : "revision-requested",
                result.designName,
            );
            onClose();
        } catch (error) {
            setReviewError(error instanceof Error ? error.message : "Unable to update project review.");
        } finally {
            setReviewing(false);
        }
    }

    async function handlePublicVisibilityChange(isPublic: boolean) {
        if (savingVisibility) return;
        setSavingVisibility(true);
        setVisibilityError("");
        try {
            const result = await setAdminProjectPublicVisibility(project.projectId, isPublic);
            onPublicVisibilityChanged?.(project.projectId, result.isPublic);
        } catch (error) {
            console.error("Failed to update project public visibility:", error);
            setVisibilityError(
                error instanceof Error ? error.message : "Unable to update project visibility."
            );
        } finally {
            setSavingVisibility(false);
        }
    }

    async function handleSaveDesignName() {
        if (savingDesignName) return;
        const nextName = designName.trim();
        if (!nextName || nextName.length > 80) return;
        setSavingDesignName(true);
        setDesignNameError("");
        try {
            const result = await renameAdminDesignProject(project.projectId, nextName);
            setDesignName(result.designName);
            onDesignNameChanged?.(project.projectId, result.designName);
            toast.success("Design name saved.");
            await refreshActivity();
        } catch (error) {
            console.error("Failed to rename design project:", error);
            const message = error instanceof Error ? error.message : "Unable to rename design project.";
            setDesignNameError(message);
            toast.error(message);
        } finally {
            setSavingDesignName(false);
        }
    }

    async function handleRemoveDesign() {
        if (savingDesignState) return;
        setSavingDesignState(true);
        try {
            const result = await removeAdminDesignProject(project.projectId);
            onDesignRemoved?.(project.projectId, result.designName, result.removedAt);
            setDesignName(result.designName);
            setRemovalOpen(false);
            toast.success("Design removed from Design Projects.");
            await refreshActivity();
        } catch (error) {
            console.error("Failed to remove design project:", error);
            toast.error(error instanceof Error ? error.message : "Unable to remove design project.");
        } finally {
            setSavingDesignState(false);
        }
    }

    async function handleRestoreDesign() {
        if (savingDesignState) return;
        setSavingDesignState(true);
        try {
            const result = await restoreAdminDesignProject(project.projectId);
            onDesignRestored?.(project.projectId, result.designName);
            setDesignName(result.designName);
            toast.success("Design restored to Design Projects.");
            await refreshActivity();
        } catch (error) {
            console.error("Failed to restore design project:", error);
            toast.error(error instanceof Error ? error.message : "Unable to restore design project.");
        } finally {
            setSavingDesignState(false);
        }
    }

    // The one "open the design" button, labelled by what it will open.
    const viewDesign = isSubmitted
        ? { label: `View submitted design (v${project.submittedVersionNumber ?? "legacy"})`, snapshot: "submitted" as const }
        : isApproved
            ? { label: "View approved design", snapshot: "approved" as const }
            : isAdminManaged
                ? { label: "View latest saved design", snapshot: undefined }
                : null;

    return (
        <>
        <div className="grid min-h-0 flex-1 md:grid-cols-[1.3fr_1fr]">
            {/* LEFT: preview + open design */}
            <div className="flex min-h-0 flex-col gap-4 border-b border-border/60 bg-muted/10 p-6 md:border-b-0 md:border-r">
                <div className="flex min-h-48 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-border/60 bg-background">
                    {hasThumbnail ? (
                        <img
                            src={project.thumbnailUrl}
                            alt={`${project.projectName} preview`}
                            onError={() => setImgError(true)}
                            className="h-full w-full object-cover"
                        />
                    ) : (
                        <div className="text-center text-muted-foreground">
                            <FolderOpen size={32} className="mx-auto mb-2" />
                            <p className="text-sm">No preview available</p>
                        </div>
                    )}
                </div>

                {viewDesign && (
                    <Button
                        type="button"
                        size="lg"
                        className="w-full"
                        onClick={() => onReviewClientDesign(project, viewDesign.snapshot)}
                    >
                        <Eye size={16} />
                        {viewDesign.label}
                    </Button>
                )}
            </div>

            {/* RIGHT: details */}
            <div className="flex min-h-0 flex-col gap-6 overflow-y-auto p-6 pr-12 md:p-8 md:pr-12">
                {/* Title + status */}
                <header>
                    <Badge variant="outline" className="mb-2 capitalize">
                        {status.replaceAll("-", " ")}
                    </Badge>
                    {isDesignVariant && isRemoved && (
                        <Badge variant="secondary" className="mb-2 ml-2">
                            Removed
                        </Badge>
                    )}
                    <h2 className="break-words text-2xl font-semibold">{project.projectName}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                        {project.ownerName || "Unknown user"} · Updated {formatProjectDate(project.updatedAt)}
                    </p>
                    {isApproved && (
                        <p className="mt-1 text-xs text-muted-foreground">
                            Approved {formatProjectDate(project.approvedAt)} by{" "}
                            {project.approvedByName || project.approvedBy || "Admin"}
                        </p>
                    )}
                </header>

                {/* Review (only when something needs a decision) */}
                {isSubmitted && (
                    <section className="space-y-3 rounded-lg border border-border/60 p-4">
                        <h3 className="text-sm font-medium">Review this submission</h3>
                        <label className="grid gap-1 text-xs text-muted-foreground">
                            Feedback (required only if you request changes)
                            <textarea
                                value={reviewReason}
                                onChange={event => setReviewReason(event.target.value)}
                                maxLength={2000}
                                rows={3}
                                placeholder="What should the client change?"
                                className="rounded-md border border-input bg-background p-2 text-sm text-foreground"
                            />
                        </label>
                        {reviewError && (
                            <p role="alert" className="text-xs text-destructive">{reviewError}</p>
                        )}
                        <div className="flex gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                className="flex-1"
                                onClick={() => void handleReview("request-revision")}
                                disabled={reviewing || !reviewReason.trim()}
                            >
                                Request changes
                            </Button>
                            <Button
                                type="button"
                                className="flex-1"
                                onClick={() => void handleReview("approve")}
                                disabled={reviewing}
                            >
                                Approve
                            </Button>
                        </div>
                    </section>
                )}

                {/* Key facts */}
                <dl className="space-y-5">
                    {!isDesignVariant && <div>
                        <dt className="text-xs text-muted-foreground">Estimated cost</dt>
                        <dd className="mt-1 flex flex-wrap items-center justify-between gap-3">
                            <span className="text-lg font-medium">{formatCost(project)}</span>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={handleDownloadPdf}
                                disabled={generatingPdf}
                            >
                                <Download size={14} />
                                {generatingPdf ? "Generating..." : "Cost breakdown PDF"}
                            </Button>
                        </dd>
                        {pdfError && (
                            <p className="mt-2 text-xs text-destructive" role="alert">{pdfError}</p>
                        )}
                    </div>}

                    {!isDesignVariant && !isApproved && <div>
                        <dt className="text-xs text-muted-foreground">Deadline (Philippine time)</dt>
                        <dd className="mt-1">
                            {!editingDeadline ? (
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <span className="text-base font-medium">
                                        {project.deadline ? formatProjectDate(project.deadline) : "Not set"}
                                    </span>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => {
                                            setDeadlineSaved(false);
                                            setEditingDeadline(true);
                                        }}
                                    >
                                        {project.deadline ? "Change" : "Set deadline"}
                                    </Button>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    <input
                                        id="project-deadline"
                                        type="datetime-local"
                                        aria-label="Project deadline"
                                        value={deadline}
                                        min={getTomorrowLocalDateTime()}
                                        onChange={event => {
                                            const nextDeadline = event.target.value;
                                            if (
                                                nextDeadline &&
                                                nextDeadline.slice(0, 10) <= getTodayLocalDate()
                                            ) {
                                                setDeadlineError("Choose a deadline after today.");
                                                return;
                                            }
                                            setDeadline(nextDeadline);
                                            setDeadlineError("");
                                        }}
                                        disabled={savingDeadline}
                                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                                    />
                                    <input
                                        value={deadlineReason}
                                        onChange={event => setDeadlineReason(event.target.value)}
                                        maxLength={1000}
                                        placeholder="Reason for change (optional)"
                                        aria-label="Reason for deadline change"
                                        className="h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
                                    />
                                    <div className="flex gap-2">
                                        <Button
                                            type="button"
                                            size="sm"
                                            onClick={handleSaveDeadline}
                                            disabled={savingDeadline || !deadline || !isValidProjectDeadline(deadline)}
                                        >
                                            <Save size={14} />
                                            {savingDeadline ? "Saving..." : "Save"}
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => {
                                                setEditingDeadline(false);
                                                setDeadline(normalizeProjectDeadlineForInput(project.deadline));
                                                setDeadlineError("");
                                            }}
                                            disabled={savingDeadline}
                                        >
                                            Cancel
                                        </Button>
                                    </div>
                                </div>
                            )}
                            {deadlineSaved && (
                                <p className="mt-2 text-xs text-green-600" role="status">Deadline saved.</p>
                            )}
                            {deadlineError && (
                                <p className="mt-2 text-xs text-destructive" role="alert">{deadlineError}</p>
                            )}
                        </dd>
                    </div>}

                    {!isDesignVariant && project.deadlineExtensionRequest?.status === "pending" && (
                        <div
                            role="status"
                            className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
                        >
                            <p className="font-medium">
                                ⚠ {project.deadlineExtensionRequest.requestedByName || "A client"} requested a deadline extension
                            </p>
                            {project.deadlineExtensionRequest.reason && (
                                <p className="mt-1 whitespace-pre-wrap text-xs">
                                    {project.deadlineExtensionRequest.reason}
                                </p>
                            )}
                            <p className="mt-1 text-xs text-amber-900/80">
                                Requested {formatRequestedAt(project.deadlineExtensionRequest.requestedAt)}
                            </p>
                        </div>
                    )}

                    {(isSubmitted || isApproved) && (
                        <div>
                            <dt className="text-xs text-muted-foreground">Public sharing consent</dt>
                            <dd className="mt-1 text-base font-medium">
                                {consentGranted
                                    ? `Granted · ${project.publicConsentAt
                                        ? formatProjectDate(project.publicConsentAt)
                                        : "date unavailable"}`
                                    : "No consent"}
                            </dd>
                            {isSubmitted && consentGranted && (
                                <div className="mt-3 space-y-1">
                                    <label
                                        htmlFor="submitted-design-name"
                                        className="block text-xs text-muted-foreground"
                                    >
                                        Design name (optional)
                                    </label>
                                    <input
                                        id="submitted-design-name"
                                        value={designName}
                                        onChange={event => setDesignName(event.target.value)}
                                        maxLength={80}
                                        placeholder="Design Inspiration #12"
                                        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
                                    />
                                    <div className="flex items-start justify-between gap-2 text-[11px] text-muted-foreground">
                                        <p>
                                            Leave blank to use the default. You can rename it later in Design Projects. Don't include client names.
                                        </p>
                                        <span className="shrink-0">{designName.length}/80</span>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </dl>

                {isDesignVariant && isApproved && consentGranted && (
                    <section className="space-y-3 rounded-lg border border-border/60 p-4">
                        <div>
                            <label
                                htmlFor="approved-design-name"
                                className="text-sm font-medium"
                            >
                                Design name
                            </label>
                            <input
                                id="approved-design-name"
                                value={designName}
                                onChange={event => setDesignName(event.target.value)}
                                maxLength={80}
                                disabled={isRemoved || savingDesignName}
                                className="mt-2 h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground disabled:opacity-50"
                            />
                            <div className="mt-1 flex items-center justify-between gap-2">
                                <span className="text-[11px] text-muted-foreground">{designName.length}/80</span>
                                <Button
                                    type="button"
                                    size="sm"
                                    onClick={() => void handleSaveDesignName()}
                                    disabled={
                                        isRemoved ||
                                        savingDesignName ||
                                        !designName.trim() ||
                                        designName.trim().length > 80 ||
                                        designName.trim() === (project.designName ?? "")
                                    }
                                >
                                    <Save size={14} />
                                    {savingDesignName ? "Saving..." : "Save"}
                                </Button>
                            </div>
                            {designNameError && (
                                <p role="alert" className="mt-2 text-xs text-destructive">
                                    {designNameError}
                                </p>
                            )}
                        </div>
                    </section>
                )}

                {/* Public visibility (design projects only) */}
                {isDesignVariant && isApproved && (
                    <section className="rounded-lg border border-border/60 p-4">
                        <div className="flex items-center justify-between gap-4">
                            <div className="min-w-0">
                                <h3 className="text-sm font-medium">
                                    Public visibility ·{" "}
                                    <span className={isPublic ? "text-green-600" : "text-muted-foreground"}>
                                        {savingVisibility ? "Updating..." : isPublic ? "Public" : "Private"}
                                    </span>
                                </h3>
                                <p className="mt-1 text-xs text-muted-foreground">
                                    {consentGranted
                                        ? "Turn on to show this approved design publicly."
                                        : "The client has not given consent, so this project can't be made public."}
                                </p>
                            </div>
                            <button
                                type="button"
                                role="switch"
                                aria-checked={isPublic}
                                aria-label="Make approved project public"
                                onClick={() => void handlePublicVisibilityChange(!isPublic)}
                                disabled={savingVisibility || isRemoved || (!isPublic && !consentGranted)}
                                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50 ${
                                    isPublic ? "bg-green-600" : "bg-gray-500"
                                }`}
                            >
                                <span
                                    className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${
                                        isPublic ? "translate-x-5" : "translate-x-0"
                                    }`}
                                />
                            </button>
                        </div>
                        {visibilityError && (
                            <p role="alert" className="mt-2 text-xs text-destructive">
                                {visibilityError}
                            </p>
                        )}
                    </section>
                )}

                {!isDesignVariant && (
                    <ActivityTimeline activities={activities} error={activityError} />
                )}
                {isDesignVariant && isApproved && consentGranted && (
                    isRemoved ? (
                        <Button
                            type="button"
                            variant="outline"
                            className="w-full"
                            onClick={() => void handleRestoreDesign()}
                            disabled={savingDesignState}
                        >
                            <RotateCcw size={14} />
                            {savingDesignState ? "Restoring..." : "Restore to Design Projects"}
                        </Button>
                    ) : (
                        <Button
                            type="button"
                            variant="outline"
                            className="w-full border-destructive/40 text-destructive hover:bg-destructive/5"
                            onClick={() => setRemovalOpen(true)}
                            disabled={savingDesignState}
                        >
                            <Trash2 size={14} />
                            Remove from Design Projects
                        </Button>
                    )
                )}
            </div>
        </div>
        <AlertDialog open={removalOpen} onOpenChange={open => {
            if (!savingDesignState) setRemovalOpen(open);
        }}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>Remove from Design Projects?</AlertDialogTitle>
                    <AlertDialogDescription>
                        This design will no longer appear in Design Projects or in clients' Design Inspirations. The client's approved project is not changed, and you can restore it anytime from the Removed filter.
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel disabled={savingDesignState}>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                        onClick={event => {
                            event.preventDefault();
                            void handleRemoveDesign();
                        }}
                        disabled={savingDesignState}
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                        {savingDesignState ? "Removing..." : "Remove"}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
        </>
    );
}

// ---------------------------------------------------------------------------
// Activity timeline
// ---------------------------------------------------------------------------
const INITIAL_ACTIVITY_COUNT = 3;

const ACTION_LABELS: Record<string, string> = {
    "deadline-extension-requested": "Extension requested",
    "deadline-updated": "Deadline changed",
    "deadline-changed": "Deadline changed",
    "deadline-set": "Deadline set",
    "approve": "Design approved",
    "approved": "Design approved",
    "request-revision": "Changes requested",
    "revision-requested": "Changes requested",
    "submitted": "Design submitted",
    "submit": "Design submitted",
    "design-renamed": "Design renamed",
    "design-removed": "Design removed",
    "design-restored": "Design restored",
    "created": "Project created",
    "assigned": "Project assigned"
};

function actionLabel(action: string): string {
    if (ACTION_LABELS[action]) return ACTION_LABELS[action];
    const text = action.replaceAll("-", " ").replaceAll("_", " ").trim();
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function toMillis(value: unknown): number {
    if (!value) return 0;
    if (typeof value === "object" && value !== null) {
        const v = value as { toMillis?: () => number; toDate?: () => Date };
        if (typeof v.toMillis === "function") return v.toMillis();
        if (typeof v.toDate === "function") return v.toDate().getTime();
        if (value instanceof Date) return value.getTime();
    }
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string") {
        const ms = new Date(value).getTime();
        if (!Number.isNaN(ms)) return ms;
    }
    return 0;
}

function formatWhen(value: unknown): string {
    const ms = toMillis(value);
    if (!ms) return "Unknown time";
    const diff = Date.now() - ms;
    const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
    if (diff < MIN) return "Just now";
    if (diff < HOUR) return `${Math.floor(diff / MIN)} min ago`;
    if (diff < DAY) return `${Math.floor(diff / HOUR)} hr ago`;
    if (diff < 7 * DAY) return `${Math.floor(diff / DAY)} day${Math.floor(diff / DAY) > 1 ? "s" : ""} ago`;
    return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatFullWhen(value: unknown): string {
    const ms = toMillis(value);
    return ms
        ? new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
        : "Unknown time";
}

function formatRequestedAt(value: unknown): string {
    const ms = toMillis(value);
    return ms
        ? new Intl.DateTimeFormat("en-PH", {
            timeZone: "Asia/Manila",
            dateStyle: "medium",
            timeStyle: "short"
        }).format(new Date(ms))
        : "date unavailable";
}

const ISO_LIKE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?/;

function isSimpleValue(value: unknown): boolean {
    return value === null || ["string", "number", "boolean"].includes(typeof value);
}

function formatActivityValue(value: unknown): string {
    if (value === null || value === undefined || value === "") return "none";
    if (typeof value === "string" && ISO_LIKE.test(value)) {
        // Deadlines are stored as Philippine local time without an offset.
        const date = new Date(value.length > 10 && !/[zZ]|[+-]\d{2}:\d{2}$/.test(value) ? `${value}+08:00` : value);
        if (!Number.isNaN(date.getTime())) {
            return date.toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: value.length > 10 ? "short" : undefined,
                timeZone: "Asia/Manila"
            });
        }
    }
    if (typeof value !== "object") return String(value);
    try {
        return JSON.stringify(value);
    } catch {
        return "value unavailable";
    }
}

function ActivityTimeline({
    activities,
    error
}: {
    activities: Activity;
    error: string;
}) {
    const [showAll, setShowAll] = useState(false);

    // Newest first.
    const sorted = [...activities].sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
    const visible = showAll ? sorted : sorted.slice(0, INITIAL_ACTIVITY_COUNT);
    const hiddenCount = sorted.length - visible.length;

    return (
        <details className="group border-t border-border/60 pt-4">
            <summary className="mb-3 flex cursor-pointer list-none items-center justify-between text-sm font-medium text-muted-foreground">
                Recent activity{sorted.length ? ` (${sorted.length})` : ""}
                <ChevronDown size={16} className="transition-transform group-open:rotate-180" />
            </summary>

            {error ? (
                <p className="text-xs text-destructive">{error}</p>
            ) : sorted.length === 0 ? (
                <p className="text-xs text-muted-foreground">Nothing has happened on this project yet.</p>
            ) : (
                <>
                    <ol className="relative space-y-4 border-l border-border/60 pl-5">
                        {visible.map(activity => {
                            // Only show simple before/after values (e.g. dates).
                            // Technical objects such as submission IDs are hidden.
                            const prev = isSimpleValue(activity.previousValue) ? activity.previousValue : undefined;
                            const next = isSimpleValue(activity.newValue) ? activity.newValue : undefined;
                            const hasChange = prev !== undefined || next !== undefined;
                            return (
                                <li key={activity.id} className="relative">
                                    <span
                                        aria-hidden="true"
                                        className="absolute -left-[25px] top-1.5 h-2 w-2 rounded-full bg-muted-foreground/40"
                                    />
                                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                                        <p className="text-sm font-medium text-muted-foreground">{actionLabel(activity.action)}</p>
                                        <time
                                            className="text-xs text-muted-foreground"
                                            title={formatFullWhen(activity.createdAt)}
                                        >
                                            {formatWhen(activity.createdAt)}
                                        </time>
                                    </div>
                                    {activity.actorName ? (
                                        <p className="text-xs text-muted-foreground">
                                            by {activity.actorName}
                                        </p>
                                    ) : null}
                                    {activity.description ? (
                                        <p className="mt-1 text-xs text-muted-foreground/80">{activity.description}</p>
                                    ) : null}
                                    {hasChange && (
                                        <p className="mt-1 rounded-md bg-muted/30 px-2 py-1 text-xs text-muted-foreground/80">
                                            {prev !== undefined && (
                                                <span>{formatActivityValue(prev)}</span>
                                            )}
                                            {prev !== undefined && next !== undefined && (
                                                <span className="mx-1.5">→</span>
                                            )}
                                            {next !== undefined && (
                                                <span className="font-medium">
                                                    {formatActivityValue(next)}
                                                </span>
                                            )}
                                        </p>
                                    )}
                                </li>
                            );
                        })}
                    </ol>

                    {(hiddenCount > 0 || showAll) && sorted.length > INITIAL_ACTIVITY_COUNT && (
                        <button
                            type="button"
                            onClick={() => setShowAll(current => !current)}
                            className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                            {showAll ? "Show less" : `Show ${hiddenCount} older`}
                            <ChevronDown
                                size={14}
                                className={showAll ? "rotate-180" : ""}
                            />
                        </button>
                    )}
                </>
            )}
        </details>
    );
}