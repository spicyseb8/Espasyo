import { validateStructuralLayout } from "./structuralValidation.ts";
import type { ManagedEditorFloor, ManagedStructure } from "./structureTypes.ts";
import type { StructuralValidationResult } from "./structuralValidation.ts";

export interface LayoutConfirmationPreparation {
    validation: StructuralValidationResult;
    confirmedStructure: ManagedStructure | null;
}

export function areAllFloorLayoutsConfirmed(floors: ManagedEditorFloor[]): boolean {
    return floors.length > 0 && floors.every(floor => floor.structure.layoutConfirmed);
}

export function prepareLayoutConfirmation(
    structure: ManagedStructure,
    floors: ManagedEditorFloor[]
): LayoutConfirmationPreparation {
    const validation = validateStructuralLayout(floors);
    return {
        validation,
        confirmedStructure: validation.canConfirm
            ? { ...structure, layoutConfirmed: true }
            : null
    };
}
