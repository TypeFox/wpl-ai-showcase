import type { ReactElement, ReactNode } from "react";

// small inline SVG icons for the sim run controls. They inherit the button's
// text color via `currentColor` and are decorative (the button label carries
// the meaning), so they are hidden from assistive tech.

function Icon({ children }: { readonly children: ReactNode }): ReactElement {
    return (
        <svg
            className="sim-button-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
        >
            {children}
        </svg>
    );
}

/** A play triangle, for starting the run. */
export function PlayIcon(): ReactElement {
    return (
        <Icon>
            <path d="M7 4l13 8-13 8z" fill="currentColor" />
        </Icon>
    );
}

/** Two pause bars, for pausing the run. */
export function PauseIcon(): ReactElement {
    return (
        <Icon>
            <rect x="6" y="4" width="4" height="16" fill="currentColor" />
            <rect x="14" y="4" width="4" height="16" fill="currentColor" />
        </Icon>
    );
}

/** A clockwise arrow, for restarting the run from the pinned seed. */
export function RestartIcon(): ReactElement {
    return (
        <Icon>
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <path d="M21 3v6h-6" />
        </Icon>
    );
}

/** A counterclockwise arrow, for resetting to the shipped defaults. */
export function ResetIcon(): ReactElement {
    return (
        <Icon>
            <path d="M3 12a9 9 0 1 0 2.64-6.36" />
            <path d="M3 3v6h6" />
        </Icon>
    );
}
