import type { SVGProps } from "react";

/**
 * Hibiki brand mark sourced from `hibikidinamikcolor.svg`. Every shape uses
 * `currentColor` so the logo follows the active Material 3 dynamic color
 * scheme (e.g. `text-on-primary` on a `bg-primary` surface).
 */
export function HibikiLogo({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <g
        fill="currentColor"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="256" cy="256" r="196" fill="none" strokeWidth="18" />

        <circle
          cx="256"
          cy="256"
          r="118"
          fill="none"
          strokeWidth="10"
          strokeDasharray="150 65 210 55 120 40"
        />
        <circle
          cx="256"
          cy="256"
          r="92"
          fill="none"
          strokeWidth="8"
          strokeDasharray="110 80 160 60"
        />

        <path
          d="M 278 118 C 298 118, 306 126, 308 140 C 314 166, 356 178, 358 214 C 360 236, 344 252, 336 254 C 332 255, 330 250, 334 244 C 340 234, 342 220, 334 206 C 326 192, 308 184, 294 176 L 294 282 C 294 316, 266 340, 232 340 C 202 340, 182 320, 182 294 C 182 268, 206 246, 238 246 C 252 246, 262 250, 268 256 L 268 134 C 268 124, 272 118, 278 118 Z"
          stroke="none"
        />

        <g fill="none" strokeWidth="10">
          <path d="M 102 186 A 56 56 0 0 1 198 148" />
          <path d="M 118 186 A 40 40 0 0 1 182 160" />
          <path d="M 134 186 A 24 24 0 0 1 168 172" />
        </g>

        <g fill="none" strokeWidth="10">
          <path d="M 96 318 A 60 60 0 0 1 194 366" />
          <path d="M 112 324 A 42 42 0 0 1 178 360" />
          <path d="M 128 332 A 24 24 0 0 1 162 354" />
        </g>

        <g fill="none" strokeWidth="10">
          <path d="M 282 406 A 56 56 0 0 1 388 378" />
          <path d="M 298 406 A 40 40 0 0 1 372 384" />
          <path d="M 314 406 A 24 24 0 0 1 356 392" />
        </g>

        <g transform="translate(362, 148) scale(0.9)">
          <path
            d="M0,-28 C10,-28 16,-14 6,-6 C16,-14 30,-8 26,4 C22,16 8,14 4,4 C8,14 14,28 2,30 C-10,32 -14,16 -4,6 C-14,16 -28,12 -26,0 C-24,-12 -10,-12 -4,-4 C-10,-12 -10,-28 0,-28 Z"
            fill="none"
            strokeWidth="8"
          />
          <circle cx="0" cy="0" r="5" stroke="none" />
        </g>

        <g transform="translate(398, 224) scale(1.05)">
          <path
            d="M0,-28 C10,-28 16,-14 6,-6 C16,-14 30,-8 26,4 C22,16 8,14 4,4 C8,14 14,28 2,30 C-10,32 -14,16 -4,6 C-14,16 -28,12 -26,0 C-24,-12 -10,-12 -4,-4 C-10,-12 -10,-28 0,-28 Z"
            fill="none"
            strokeWidth="8"
          />
          <circle cx="0" cy="0" r="5" stroke="none" />
        </g>

        <g transform="translate(392, 306) scale(0.85)">
          <path
            d="M0,-28 C10,-28 16,-14 6,-6 C16,-14 30,-8 26,4 C22,16 8,14 4,4 C8,14 14,28 2,30 C-10,32 -14,16 -4,6 C-14,16 -28,12 -26,0 C-24,-12 -10,-12 -4,-4 C-10,-12 -10,-28 0,-28 Z"
            fill="none"
            strokeWidth="8"
          />
          <circle cx="0" cy="0" r="5" stroke="none" />
        </g>
      </g>
    </svg>
  );
}
