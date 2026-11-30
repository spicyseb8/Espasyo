import {
    useCallback,
    useEffect,
    useRef,
    useState
} from "react";

import {
    EditorContext
} from "./EditorContext";

import {
    editorReducer,
    syncEditorFloor
} from "./editor/editorReducer";

import {
    initialState
} from "./editor/initialState";

import type {
    EditorState
} from "./editor/types";
import {
    isProjectReadOnlyByDeadline
} from "../services/projectDeadlineService";
import type {
    EditorAction
} from "./editor/editorActions";
import {
    isProjectDeadlineExemptAction
} from "./editor/editorActions";
import { canDispatchInViewOnly } from "./editor/viewOnly";
import {
    PROJECT_BUDGET_ACTION_EVENT
} from "../engine/cost/ProjectBudget";

import {
    createFloorPlanSnapshot,
    createEditorSnapshot,
    restoreFloorPlanSnapshot,
    restoreEditorSnapshot,
    trimHistory
} from "./editor/EditorHistory";

import type {
    FloorPlanSnapshot,
    EditorSnapshot
} from "./editor/EditorHistory";

function publishBudgetAction(isRelevant: boolean): void {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(
            PROJECT_BUDGET_ACTION_EVENT,
            { detail: isRelevant }
        ));
    }
}

function isBudgetRelevantAction(action: EditorAction): boolean {
    switch (action.type) {
        case "SET_PROJECT_BUDGET":
        case "ADD_FURNITURE":
        case "UPDATE_FURNITURE":
        case "REMOVE_FURNITURE":
        case "REMOVE_DISCONTINUED_ASSET":
        case "ADD_DOOR":
        case "UPDATE_DOOR":
        case "REMOVE_DOOR":
        case "ADD_WINDOW":
        case "UPDATE_WINDOW":
        case "REMOVE_WINDOW":
        case "ADD_OPENING":
        case "SET_OPENING_WIDTH":
        case "SET_OPENING_HEIGHT":
        case "SET_ARCH_RISE":
        case "SET_FLOOR_FINISH":
        case "SET_FLOOR_FINISH_ALL":
        case "SET_FLOOR_PAINT_FACE":
        case "SET_FLOOR_SECTION_MATERIAL":
        case "SET_WALL_FINISH":
        case "SET_WALL_FINISHES":
        case "SET_WALL_PAINT_FACE":
        case "SET_WALL_SECTION_MATERIAL":
        case "ADD_WALL":
        case "REMOVE_WALL":
        case "SET_WALLS":
        case "SET_CORNERS":
        case "SET_WALL_HEIGHT":
            return true;
        default:
            return false;
    }
}

//==================================================
// HISTORY ACTION CLASSIFICATION
//==================================================

//--------------------------------------------------
// Floor Plan actions
//--------------------------------------------------

function isFloorPlanAction(
    action: EditorAction
): boolean {

    switch (
        action.type
    ) {

        case "ADD_WALL":
        case "REMOVE_WALL":
        case "SET_WALLS":
        case "SET_CORNERS":
        case "SET_WALL_HEIGHT":
        case "SET_WALL_THICKNESS":

            return true;

        default:

            return false;
    }
}

//--------------------------------------------------
// Global editor actions
//--------------------------------------------------

const GLOBAL_EDITOR_ACTIONS = new Set<EditorAction["type"]>([
    "ADD_FURNITURE",
    "UPDATE_FURNITURE",
    "REMOVE_FURNITURE",
    "REMOVE_DISCONTINUED_ASSET",
    "SET_PROJECT_BUDGET",
    "ADD_DOOR",
    "UPDATE_DOOR",
    "REMOVE_DOOR",
    "ADD_WINDOW",
    "UPDATE_WINDOW",
    "REMOVE_WINDOW",
    "ADD_OPENING",
    "SET_FLOOR_FINISH",
    "SET_FLOOR_PAINT_FACE",
    "SET_FLOOR_SECTION_MATERIAL",
    "SET_WALL_FINISH",
    "SET_WALL_FINISHES",
    "SET_WALL_PAINT_FACE",
    "SET_WALL_SECTION_MATERIAL"
]);

function isGlobalEditorAction(action: EditorAction): boolean {
    return GLOBAL_EDITOR_ACTIONS.has(action.type);
}
//--------------------------------------------------
// Material actions can be dispatched multiple
// times during one user action.
//
// Example:
// Apply floor material to ALL rooms
// → several SET_FLOOR_FINISH dispatches.
//
// They should create ONE Undo entry.
//--------------------------------------------------

function isMaterialAction(
    action: EditorAction
): boolean {

    switch (
        action.type
    ) {

        case "SET_FLOOR_FINISH":
        case "SET_FLOOR_PAINT_FACE":
        case "SET_FLOOR_SECTION_MATERIAL":
        case "SET_WALL_FINISH":
        case "SET_WALL_FINISHES":
        case "SET_WALL_PAINT_FACE":
        case "SET_WALL_SECTION_MATERIAL":

            return true;

        default:

            return false;
    }
}

//==================================================
// INPUT TARGET
//==================================================

function isTypingTarget(
    target: EventTarget | null
): boolean {

    const element =
        target as HTMLElement | null;

    if (!element) {
        return false;
    }

    const tag =
        element.tagName?.toLowerCase();

    return (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        element.isContentEditable
    );
}

//==================================================
// PROVIDER
//==================================================

export default function EditorProvider({

    children,
    viewOnly = false

}: {

    children:
        React.ReactNode;
    viewOnly?: boolean;

}) {

    //==================================================
    // EDITOR STATE
    //==================================================

    const [
        state,
        setState
    ] = useState<EditorState>(
        initialState
    );

    //--------------------------------------------------
    // Always keep the newest state available to
    // synchronous dispatch calls.
    //--------------------------------------------------

    const stateRef =
        useRef<EditorState>(
            initialState
        );

    //==================================================
    // FLOOR PLAN HISTORY
    //==================================================

    const floorPast =
        useRef<FloorPlanSnapshot[]>(
            []
        );

    const floorFuture =
        useRef<FloorPlanSnapshot[]>(
            []
        );

    //==================================================
    // GLOBAL EDITOR HISTORY
    //==================================================

    const editorPast =
        useRef<EditorSnapshot[]>(
            []
        );

    const editorFuture =
        useRef<EditorSnapshot[]>(
            []
        );

    //==================================================
    // FORCE HISTORY UI UPDATE
    //==================================================

    const [
        historyVersion,
        setHistoryVersion
    ] = useState(0);

    const refreshHistoryUI =
        useCallback(() => {

            setHistoryVersion(
                value =>
                    value + 1
            );

        }, []);

    //==================================================
    // PENDING FLOOR GROUP
    //==================================================
    //
    // Structural wall/corner actions are grouped when
    // they are dispatched as one editor operation:
    //
    // SET_CORNERS
    // SET_WALLS
    //
    // Those two dispatches represent ONE user action.
    //==================================================

    const pendingFloorSnapshot =
        useRef<FloorPlanSnapshot | null>(
            null
        );

    const floorGroupToken =
        useRef(0);

    //==================================================
    // PENDING GLOBAL GROUP
    //==================================================
    //
    // Used mainly for applying a material to multiple
    // rooms/walls in one click.
    //==================================================

    const pendingEditorSnapshot =
        useRef<EditorSnapshot | null>(
            null
        );

    const editorGroupToken =
        useRef(0);

    //==================================================
    // ADD FLOOR HISTORY
    //==================================================

    const pushFloorHistory =
        useCallback(
            (
                snapshot:
                    FloorPlanSnapshot
            ) => {

                floorPast.current =
                    trimHistory([
                        ...floorPast.current,
                        snapshot
                    ]);

                //--------------------------------------------------
                // A new action destroys the redo path.
                //--------------------------------------------------

                floorFuture.current =
                    [];

                refreshHistoryUI();
            },
            [
                refreshHistoryUI
            ]
        );

    //==================================================
    // ADD GLOBAL HISTORY
    //==================================================

    const pushEditorHistory =
        useCallback(
            (
                snapshot:
                    EditorSnapshot
            ) => {

                editorPast.current =
                    trimHistory([
                        ...editorPast.current,
                        snapshot
                    ]);

                //--------------------------------------------------
                // A new action destroys the redo path.
                //--------------------------------------------------

                editorFuture.current =
                    [];

                refreshHistoryUI();
            },
            [
                refreshHistoryUI
            ]
        );

    //==================================================
    // FLUSH PENDING FLOOR HISTORY
    //==================================================

    const flushPendingFloorHistory =
        useCallback(
            () => {

                if (
                    !pendingFloorSnapshot.current
                ) {
                    return;
                }

                const snapshot =
                    pendingFloorSnapshot.current;

                pendingFloorSnapshot.current =
                    null;

                floorGroupToken.current +=
                    1;

                pushFloorHistory(
                    snapshot
                );
            },
            [
                pushFloorHistory
            ]
        );

    //==================================================
    // FLUSH PENDING GLOBAL HISTORY
    //==================================================

    const flushPendingEditorHistory =
        useCallback(
            () => {

                if (
                    !pendingEditorSnapshot.current
                ) {
                    return;
                }

                const snapshot =
                    pendingEditorSnapshot.current;

                pendingEditorSnapshot.current =
                    null;

                editorGroupToken.current +=
                    1;

                pushEditorHistory(
                    snapshot
                );
            },
            [
                pushEditorHistory
            ]
        );

    //==================================================
    // SCHEDULE FLOOR GROUP COMMIT
    //==================================================

    const scheduleFloorGroupCommit =
        useCallback(() => {

            const token =
                floorGroupToken.current +
                1;

            floorGroupToken.current =
                token;

            queueMicrotask(() => {

                //--------------------------------------------------
                // SET_WALLS may have already committed the
                // group. In that case the token has changed.
                //--------------------------------------------------

                if (
                    floorGroupToken.current !==
                    token
                ) {
                    return;
                }

                flushPendingFloorHistory();
            });

        }, [
            flushPendingFloorHistory
        ]);

    //==================================================
    // SCHEDULE GLOBAL GROUP COMMIT
    //==================================================

    const scheduleEditorGroupCommit =
        useCallback(() => {

            const token =
                editorGroupToken.current +
                1;

            editorGroupToken.current =
                token;

            queueMicrotask(() => {

                if (
                    editorGroupToken.current !==
                    token
                ) {
                    return;
                }

                flushPendingEditorHistory();
            });

        }, [
            flushPendingEditorHistory
        ]);

    //==================================================
    // DISPATCH
    //==================================================

    const dispatch =
    useCallback(
        (
            action:
                EditorAction
        ) => {

            if (viewOnly && !canDispatchInViewOnly(action.type)) {
                return;
            }

            if (
                !isProjectDeadlineExemptAction(action) &&
                isProjectReadOnlyByDeadline()
            ) {
                return;
            }

            publishBudgetAction(isBudgetRelevantAction(action));

            if (action.type === "SWITCH_FLOOR") {
                flushPendingFloorHistory();
                flushPendingEditorHistory();
                const currentState = stateRef.current;
                const nextState = editorReducer(currentState, action);
                if (nextState !== currentState) {
                    stateRef.current = nextState;
                    setState(nextState);
                    refreshHistoryUI();
                }
                return;
            }

            const currentState = stateRef.current;


if (
    action.type === "LOAD_PROJECT" ||
    action.type === "CLEAR_PROJECT"
) {

    //--------------------------------------------------
    // Cancel pending grouped history.
    //--------------------------------------------------

    pendingFloorSnapshot.current =
        null;

    pendingEditorSnapshot.current =
        null;

    //--------------------------------------------------
    // Clear old project's history.
    //--------------------------------------------------

    floorPast.current =
        [];

    floorFuture.current =
        [];

    editorPast.current =
        [];

    editorFuture.current =
        [];

    //--------------------------------------------------
    // Invalidate any pending microtask group commits.
    //--------------------------------------------------

    floorGroupToken.current +=
        1;

    editorGroupToken.current +=
        1;

    //--------------------------------------------------
    // Reconstruct project state.
    //--------------------------------------------------

    const nextState =
        editorReducer(
            currentState,
            action
        );

    //--------------------------------------------------
    // Nothing changed.
    //--------------------------------------------------

    if (
        nextState ===
        currentState
    ) {
        return;
    }

    //--------------------------------------------------
    // Update state synchronously.
    //--------------------------------------------------

    stateRef.current =
        nextState;

    setState(
        nextState
    );

    //--------------------------------------------------
    // Refresh undo/redo UI.
    //--------------------------------------------------

    refreshHistoryUI();

    return;
}

                if (
                    isFloorPlanAction(action) &&
                    action.type !==
                        "SET_CORNERS" &&
                    action.type !==
                        "SET_WALLS"
                ) {

                    flushPendingFloorHistory();
                }

                if (
                    isGlobalEditorAction(action) &&
                    !isMaterialAction(action)
                ) {

                    flushPendingEditorHistory();
                }

                //--------------------------------------------------
                // Determine which history this action belongs to.
                //--------------------------------------------------

                const floorPlanAction =
                    isFloorPlanAction(
                        action
                    );

                const globalEditorAction =
                    isGlobalEditorAction(
                        action
                    );

                //--------------------------------------------------
                // Floor Plan history is only active BEFORE
                // Confirm Layout.
                //--------------------------------------------------

                const shouldRecordFloor =
                    floorPlanAction &&
                    !currentState.layoutConfirmed;

                //--------------------------------------------------
                // Design actions use global history regardless of
                // whether the legacy layout was confirmed.
                //--------------------------------------------------

                const shouldRecordGlobal =
                    globalEditorAction;

                //==================================================
                // FLOOR PLAN
                //==================================================

                if (
                    shouldRecordFloor
                ) {

                    //--------------------------------------------------
                    // SET_CORNERS begins a grouped wall operation.
                    //--------------------------------------------------

                    if (
                        action.type ===
                        "SET_CORNERS"
                    ) {

                        if (
                            !pendingFloorSnapshot.current
                        ) {

                            pendingFloorSnapshot.current =
                                createFloorPlanSnapshot(
                                    currentState
                                );
                        }

                        const nextState =
                            editorReducer(
                                currentState,
                                action
                            );

                        //--------------------------------------------------
                        // No actual change.
                        //--------------------------------------------------

                        if (
                            nextState ===
                            currentState
                        ) {
                            return;
                        }

                        stateRef.current =
                            nextState;

                        setState(
                            nextState
                        );

                        scheduleFloorGroupCommit();

                        return;
                    }

                    //--------------------------------------------------
                    // SET_WALLS completes the grouped wall operation.
                    //--------------------------------------------------

                    if (
                        action.type ===
                        "SET_WALLS"
                    ) {

                        //--------------------------------------------------
                        // If no SET_CORNERS came before it, this is
                        // still a valid standalone state change.
                        //--------------------------------------------------

                        if (
                            !pendingFloorSnapshot.current
                        ) {

                            pendingFloorSnapshot.current =
                                createFloorPlanSnapshot(
                                    currentState
                                );
                        }

                        const nextState =
                            editorReducer(
                                currentState,
                                action
                            );

                        if (
                            nextState ===
                            currentState
                        ) {
                            return;
                        }

                        stateRef.current =
                            nextState;

                        setState(
                            nextState
                        );

                        //--------------------------------------------------
                        // Finish ONE history entry for the complete
                        // wall/room operation.
                        //--------------------------------------------------

                        const snapshot =
                            pendingFloorSnapshot.current;

                        pendingFloorSnapshot.current =
                            null;

                        floorGroupToken.current +=
                            1;

                        if (
                            snapshot
                        ) {

                            pushFloorHistory(
                                snapshot
                            );
                        }

                        return;
                    }

                    //--------------------------------------------------
                    // Other floor-plan action.
                    //--------------------------------------------------

                    const snapshot =
                        createFloorPlanSnapshot(
                            currentState
                        );

                    const nextState =
                        editorReducer(
                            currentState,
                            action
                        );

                    if (
                        nextState ===
                        currentState
                    ) {
                        return;
                    }

                    stateRef.current =
                        nextState;

                    setState(
                        nextState
                    );

                    pushFloorHistory(
                        snapshot
                    );

                    return;
                }

                //==================================================
                // GLOBAL EDITOR
                //==================================================

                if (
                    shouldRecordGlobal
                ) {

                    //--------------------------------------------------
                    // Materials can be dispatched several times
                    // during one button click.
                    //--------------------------------------------------

                    if (
                        isMaterialAction(action)
                    ) {

                        if (
                            !pendingEditorSnapshot.current
                        ) {

                            pendingEditorSnapshot.current =
                                createEditorSnapshot(
                                    currentState
                                );
                        }

                        const nextState =
                            editorReducer(
                                currentState,
                                action
                            );

                        if (
                            nextState ===
                            currentState
                        ) {
                            return;
                        }

                        stateRef.current =
                            nextState;

                        setState(
                            nextState
                        );

                        scheduleEditorGroupCommit();

                        return;
                    }

                    //--------------------------------------------------
                    // Normal global action.
                    //--------------------------------------------------

                    const snapshot =
                        createEditorSnapshot(
                            currentState
                        );

                    const nextState =
                        editorReducer(
                            currentState,
                            action
                        );

                    if (
                        nextState ===
                        currentState
                    ) {
                        return;
                    }

                    stateRef.current =
                        nextState;

                    setState(
                        nextState
                    );

                    pushEditorHistory(
                        snapshot
                    );

                    return;
                }

                //==================================================
                // NON-HISTORY ACTION
                //==================================================

                const nextState =
                    editorReducer(
                        currentState,
                        action
                    );

                if (
                    nextState ===
                    currentState
                ) {
                    return;
                }

                stateRef.current =
                    nextState;

                setState(
                    nextState
                );
            },
            [
                viewOnly,
                flushPendingFloorHistory,
                flushPendingEditorHistory,
                pushFloorHistory,
                pushEditorHistory,
                scheduleFloorGroupCommit,
                scheduleEditorGroupCommit
            ]
        );

    //==================================================
    // UNDO
    //==================================================

    const undo =
    useCallback(() => {

        if (viewOnly) return;

        // Do not allow undo after the project deadline.
        if (isProjectReadOnlyByDeadline()) {
            return;
        }
        if (stateRef.current.projectLocked) return;

        const currentState =
            stateRef.current;

            //--------------------------------------------------
            // Never modify anything while in walkthrough.
            //--------------------------------------------------

            if (
                currentState.walkthroughMode
            ) {
                return;
            }

            //--------------------------------------------------
            // Use floor-plan history only when there is no design
            // history to undo.
            //--------------------------------------------------

            const useFloorPlanHistory =
                !currentState.layoutConfirmed &&
                currentState.workflowType !== "admin-managed" &&
                editorPast.current.length === 0 &&
                editorFuture.current.length === 0;

            if (useFloorPlanHistory) {

                flushPendingFloorHistory();

                if (
                    floorPast.current.length ===
                    0
                ) {
                    return;
                }

                const previousSnapshot =
                    floorPast.current.pop();

                if (
                    !previousSnapshot
                ) {
                    return;
                }

                //--------------------------------------------------
                // Current state becomes redo.
                //--------------------------------------------------

                floorFuture.current =
                    [
                        createFloorPlanSnapshot(
                            currentState
                        ),
                        ...floorFuture.current
                    ];

                //--------------------------------------------------
                // Restore complete floor-plan structure.
                //--------------------------------------------------

                const snapshotState =
                    previousSnapshot.activeFloorId === currentState.activeFloorId
                        ? currentState
                        : editorReducer(currentState, {
                            type: "SWITCH_FLOOR",
                            payload: previousSnapshot.activeFloorId
                        });
                const restored =
                    syncEditorFloor(restoreFloorPlanSnapshot(
                        snapshotState,
                        previousSnapshot
                    ));

                stateRef.current =
                    restored;

                publishBudgetAction(true);
                setState(
                    restored
                );

                refreshHistoryUI();

                return;
            }

            //--------------------------------------------------
            // AFTER CONFIRM:
            // use Global Editor history.
            //--------------------------------------------------

            flushPendingEditorHistory();

            if (
                editorPast.current.length ===
                0
            ) {
                return;
            }

            const previousSnapshot =
                editorPast.current.pop();

            if (
                !previousSnapshot
            ) {
                return;
            }

            //--------------------------------------------------
            // Current editor state becomes redo.
            //--------------------------------------------------

            editorFuture.current =
                [
                    createEditorSnapshot(
                        currentState
                    ),
                    ...editorFuture.current
                ];

            //--------------------------------------------------
            // Restore furniture/assets/materials only.
            //--------------------------------------------------

            const snapshotState =
                previousSnapshot.activeFloorId === currentState.activeFloorId
                    ? currentState
                    : editorReducer(currentState, {
                        type: "SWITCH_FLOOR",
                        payload: previousSnapshot.activeFloorId
                    });
            const restored =
                syncEditorFloor(restoreEditorSnapshot(
                    snapshotState,
                    previousSnapshot
                ));

            stateRef.current =
                restored;

            publishBudgetAction(true);
            setState(
                restored
            );

            refreshHistoryUI();

        }, [
            viewOnly,
            flushPendingFloorHistory,
            flushPendingEditorHistory,
            refreshHistoryUI
        ]);

    //==================================================
    // REDO
    //==================================================

    const redo =
    useCallback(() => {

        if (viewOnly) return;

        // Do not allow redo after the project deadline.
        if (isProjectReadOnlyByDeadline()) {
            return;
        }
        if (stateRef.current.projectLocked) return;

        const currentState =
            stateRef.current;

            //--------------------------------------------------
            // Never modify anything while in walkthrough.
            //--------------------------------------------------

            if (
                currentState.walkthroughMode
            ) {
                return;
            }

            //==================================================
            // Use floor-plan history only when there is no design
            // redo history.
            //==================================================

            const useFloorPlanHistory =
                !currentState.layoutConfirmed &&
                currentState.workflowType !== "admin-managed" &&
                editorPast.current.length === 0 &&
                editorFuture.current.length === 0;

            if (useFloorPlanHistory) {

                flushPendingFloorHistory();

                if (
                    floorFuture.current.length ===
                    0
                ) {
                    return;
                }

                const nextSnapshot =
                    floorFuture.current.shift();

                if (
                    !nextSnapshot
                ) {
                    return;
                }

                //--------------------------------------------------
                // Current becomes undo.
                //--------------------------------------------------

                floorPast.current =
                    trimHistory([
                        ...floorPast.current,

                        createFloorPlanSnapshot(
                            currentState
                        )
                    ]);

                //--------------------------------------------------
                // Restore.
                //--------------------------------------------------

                const snapshotState =
                    nextSnapshot.activeFloorId === currentState.activeFloorId
                        ? currentState
                        : editorReducer(currentState, {
                            type: "SWITCH_FLOOR",
                            payload: nextSnapshot.activeFloorId
                        });
                const restored =
                    syncEditorFloor(restoreFloorPlanSnapshot(
                        snapshotState,
                        nextSnapshot
                    ));

                stateRef.current =
                    restored;

                publishBudgetAction(true);
                setState(
                    restored
                );

                refreshHistoryUI();

                return;
            }

            //==================================================
            // AFTER CONFIRM
            //==================================================

            flushPendingEditorHistory();

            if (
                editorFuture.current.length ===
                0
            ) {
                return;
            }

            const nextSnapshot =
                editorFuture.current.shift();

            if (
                !nextSnapshot
            ) {
                return;
            }

            //--------------------------------------------------
            // Current becomes undo.
            //--------------------------------------------------

            editorPast.current =
                trimHistory([
                    ...editorPast.current,

                    createEditorSnapshot(
                        currentState
                    )
                ]);

            //--------------------------------------------------
            // Restore.
            //--------------------------------------------------

            const snapshotState =
                nextSnapshot.activeFloorId === currentState.activeFloorId
                    ? currentState
                    : editorReducer(currentState, {
                        type: "SWITCH_FLOOR",
                        payload: nextSnapshot.activeFloorId
                    });
            const restored =
                syncEditorFloor(restoreEditorSnapshot(
                    snapshotState,
                    nextSnapshot
                ));

            stateRef.current =
                restored;

            publishBudgetAction(true);
            setState(
                restored
            );

            refreshHistoryUI();

        }, [
            viewOnly,
            flushPendingFloorHistory,
            flushPendingEditorHistory,
            refreshHistoryUI
        ]);

    //==================================================
    // KEYBOARD UNDO / REDO
    //==================================================

    useEffect(() => {
        if (viewOnly) return;

        function handleKeyDown(
            event: KeyboardEvent
        ) {

            //--------------------------------------------------
            // Don't steal Ctrl+Z/Y from text fields.
            //--------------------------------------------------

            if (
                isTypingTarget(
                    event.target
                )
            ) {
                return;
            }

            if (
                !event.ctrlKey &&
                !event.metaKey
            ) {
                return;
            }

            //--------------------------------------------------
            // UNDO
            //--------------------------------------------------

            if (
                event.key.toLowerCase() ===
                "z" &&
                !event.shiftKey
            ) {

                event.preventDefault();

                undo();

                return;
            }

            //--------------------------------------------------
            // REDO
            //
            // Ctrl+Y
            // Ctrl+Shift+Z
            //--------------------------------------------------

            if (
                event.key.toLowerCase() ===
                    "y" ||

                (
                    event.key.toLowerCase() ===
                        "z" &&
                    event.shiftKey
                )
            ) {

                event.preventDefault();

                redo();

                return;
            }
        }

        window.addEventListener(
            "keydown",
            handleKeyDown
        );

        return () => {

            window.removeEventListener(
                "keydown",
                handleKeyDown
            );
        };

    }, [
        undo,
        redo,
        viewOnly
    ]);

    //==================================================
    // VALUES USED BY CONTEXT
    //==================================================

    void historyVersion;

    const designHistoryActive =
        state.layoutConfirmed ||
        state.workflowType === "admin-managed" ||
        editorPast.current.length > 0 ||
        editorFuture.current.length > 0;

    const canUndo = designHistoryActive
        ? editorPast.current.length > 0
        : floorPast.current.length > 0;

    const canRedo = designHistoryActive
        ? editorFuture.current.length > 0
        : floorFuture.current.length > 0;

    //==================================================
    // PROVIDER
    //==================================================

    return (

        <EditorContext.Provider

            value={{

                state,

                dispatch,

                undo,

                redo,

                canUndo,

                canRedo,

                viewOnly

            }}

        >

            {children}

        </EditorContext.Provider>
    );
}