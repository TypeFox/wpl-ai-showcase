import {
    AstUtils,
    type AstNode,
    type ValidationAcceptor,
    type ValidationChecks,
} from "langium";
import {
    isStmt,
    isYield,
    LetDecl,
    type Branch,
    type DefaultRule,
    type ElseIf,
    type Match,
    type Policy,
    type Rule,
    type WplAstType,
} from "./generated/ast.js";
import { WPLIssues } from "./wpl-issues.js";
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
        DefaultRule: validator.checkDefaultRule,
        Rule: validator.checkRule,
        Branch: validator.checkBranch,
        ElseIf: validator.checkElseIf,
        Match: validator.checkMatch,
    };
    registry.register(checks, validator);
}

/**
 * Type check a node and report any failure as an error diagnostic.
 * @param label short prefix identifying the construct in the message
 */
function reportTypecheck(
    label: string,
    node: AstNode,
    accept: ValidationAcceptor,
): void {
    const result = typecheck(node);
    if (isFail(result)) {
        const issue = WPLIssues.TypeError;
        accept(issue.severity, issue.message(label, result.error), {
            node: result.node,
            code: issue.code,
        });
    }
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
            const issue = WPLIssues.OneRuleRequirement;
            accept(issue.severity, issue.message(), {
                node: policy,
                code: issue.code,
            });
        }

        const ruleDescrips: Set<string> = new Set<string>();
        for (const rule of rules) {
            if (ruleDescrips.has(rule.description)) {
                // duplicate
                const issue = WPLIssues.UniqueRuleDescriptions;
                accept(issue.severity, issue.message(), {
                    node: rule,
                    code: issue.code,
                });
            } else {
                ruleDescrips.add(rule.description);
            }

            // check for empty rules
            if (rule.stmts.length === 0) {
                // policy should have rules
                const issue = WPLIssues.NonEmptyRules;
                accept(issue.severity, issue.message(), {
                    node: rule,
                    code: issue.code,
                });
            }
        }

        // TODO ensure that policies don't have conditions that overlap (i.e. more than one rule that matches the same condition)
    }

    checkLetDecl(ld: LetDecl, accept: ValidationAcceptor): void {
        reportTypecheck("LetDecl", ld, accept);
    }

    checkRule(rule: Rule, accept: ValidationAcceptor): void {
        reportTypecheck("Rule", rule, accept);
    }

    checkBranch(branch: Branch, accept: ValidationAcceptor): void {
        reportTypecheck("Branch", branch, accept);
    }

    checkElseIf(elseif: ElseIf, accept: ValidationAcceptor): void {
        reportTypecheck("ElseIf", elseif, accept);
    }

    checkMatch(match: Match, accept: ValidationAcceptor): void {
        reportTypecheck("Match", match, accept);
    }

    checkDefaultRule(rule: DefaultRule, accept: ValidationAcceptor): void {
        const nodes = AstUtils.streamAllContents(rule);
        for (const node of nodes) {
            if (isStmt(node) && isYield(node)) {
                const issue = WPLIssues.NoDefaultYield;
                accept(issue.severity, issue.message(), {
                    node,
                    code: issue.code,
                });
            }
        }
    }
}
