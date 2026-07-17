/**
 * WPL Issue Code Management
 */

import type { ValidationSeverity } from "langium";

/**
 * Distinct issue codes
 */
enum WPLIssueCode {
    TypeError = 1,

    OneRuleRequirement = 2,
    UniqueRuleDescriptions = 3,
    NonEmptyRules = 4,
    NoDefaultYield = 5,
}

/**
 * Issue format
 */
export interface WPLIssue {
    code: WPLIssueCode;
    severity: ValidationSeverity;
    message: (...args: string[]) => string;
}

/**
 * WPL Issues for Validation
 */
export const WPLIssues: Record<keyof typeof WPLIssueCode, WPLIssue> = {
    TypeError: {
        code: WPLIssueCode.TypeError,
        severity: "error",
        message: (label: string, error: string) => {
            return `Type Error on ${label}: ${error}`;
        },
    },

    OneRuleRequirement: {
        code: WPLIssueCode.OneRuleRequirement,
        severity: "warning",
        message: () => "A policy should have at least one rule in it.",
    },

    UniqueRuleDescriptions: {
        code: WPLIssueCode.UniqueRuleDescriptions,
        severity: "error",
        message: () => "Rule descriptions must be unique across rules",
    },

    NonEmptyRules: {
        code: WPLIssueCode.NonEmptyRules,
        severity: "warning",
        message: () =>
            "Rules should be non-empty with zero or more statements.",
    },

    NoDefaultYield: {
        code: WPLIssueCode.NoDefaultYield,
        severity: "error",
        message: () => "The default rule cannot yield.",
    },
};
