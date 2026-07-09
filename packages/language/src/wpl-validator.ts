import type { ValidationAcceptor, ValidationChecks } from "langium";
import type { WplAstType, Person } from "./generated/ast.js";
import type { WplServices } from "./wpl-module.js";

/**
 * Register custom validation checks.
 */
export function registerValidationChecks(services: WplServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.WplValidator;
    const checks: ValidationChecks<WplAstType> = {
        Person: validator.checkPersonStartsWithCapital,
    };
    registry.register(checks, validator);
}

/**
 * Implementation of custom validations.
 */
export class WplValidator {
    checkPersonStartsWithCapital(
        person: Person,
        accept: ValidationAcceptor,
    ): void {
        if (person.name) {
            const firstChar = person.name.substring(0, 1);
            if (firstChar.toUpperCase() !== firstChar) {
                accept("warning", "Person name should start with a capital.", {
                    node: person,
                    property: "name",
                });
            }
        }
    }
}
