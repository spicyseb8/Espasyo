import { validateStructuralLayout } from "./structuralValidation.ts";
import type { ManagedEditorFloor, ManagedStructure } from "./structureTypes.ts";
import type { StructuralValidationResult } from "./structuralValidation.ts";

export interface LayoutConfirmationPreparation {
    validation: StructuralValidationResult;
    confirmedStructure: ManagedStructure | null;
}

export function prepareLayoutConfirmation(
    structure: ManagedStructure,
    floors: ManagedEditorFloor[]
): LayoutConfirmationPreparation {
    const validation = validateStructuralLayout(floors);
    return {
        validation,
        confirmedStructure: validation.hasBlockingErrors
            ? null
            : { ...structure, layoutConfirmed: true }
    };
}
