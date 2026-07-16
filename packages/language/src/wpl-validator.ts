import { AstUtils, type ValidationAcceptor, type ValidationChecks } from "langium";
import { isStmt, isYield, LetDecl, type DefaultRule, type Policy, type WplAstType } from "./generated/ast.js";
import type { WplServices } from "./wpl-module.js";
import { isFail, typecheck } from "./wpl-typechecker.js";

/**
 * Register custom validation checks.
 */
export function registerValidationChecks(services: WplServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.WplValidator;
    const checks: ValidationChecks<WplAstType> = {
        LetDecl: validator.checkLetDecl,
        Policy: validator.checkPolicy,
        DefaultRule: validator.checkDefaultRule
    };
    registry.register(checks, validator);
}

/**
 * Implementation of custom validations.
 */
export class WplValidator {
    /**
     * Checks certain policy properties, ensuring that no two ones are the same
     * @param policy
     * @param accept
     */
    checkPolicy(policy: Policy, accept: ValidationAcceptor): void {
        const rules = policy.rules;

        if (!policy.isLibrary && rules.length === 0) {
            accept(
                "warning",
                "A policy should have at least one rule in it.",
                {
                    node: policy
                }
            )
        }

        const ruleDescrips: Set<string> = new Set<string>();
        for (const rule of rules) {
            if (ruleDescrips.has(rule.description)) {
                // duplicate
                accept(
                    "error",
                    "Rule descriptions must be unique across rules",
                    {
                        node: rule,
                        property: "description",
                    },
                );
            } else {
                ruleDescrips.add(rule.description);
            }

            // check for empty rules
            if (rule.stmts.length === 0) {
                // policy should have rules
                accept(
                    "warning",
                    "Rules should be non-empty with zero or more statements.",
                    {
                        node: rule,
                    },
                );
            }
        }

        // TODO ensure that policies don't have conditions that overlap (i.e. more than one rule that matches the same condition)
    }

    checkLetDecl(ld: LetDecl, accept: ValidationAcceptor): void {
        const result = typecheck(ld);
        if (isFail(result)) {
            accept(
                "error",
                "TC LetDecl: " + result.error,
                {
                    node: result.node
                }
            );
        }
    }

    checkDefaultRule(rule: DefaultRule, accept: ValidationAcceptor): void {
        const nodes = AstUtils.streamAllContents(rule);
        for (const node of nodes) {
            if (isStmt(node) && isYield(node)) {
                accept(
                    "error",
                    "Cannot yield in the default rule!",
                    {
                        node,
                    },
                );
            }
        }
    }
}
