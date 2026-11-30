// The Argus mark: an eye whose iris is three arcs, one per member. Two are lit and one is dim: 2 of 3 signed.
// The pupil is the one light in the room, the same light the phone gives the amount once every check passes.
// It blinks now and then. With reduced motion it holds still.
export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg className="logo" viewBox="52 108 408 296" width={size * 1.38} height={size} aria-hidden="true">
      <defs>
        <radialGradient id="argus-glow"><stop offset="0" stopColor="#fff" stopOpacity=".55" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
      </defs>
      <g className="lid">
        <path d="M64 256C128 150 196 122 256 122S384 150 448 256C384 362 316 390 256 390S128 362 64 256Z" fill="none" stroke="currentColor" strokeOpacity=".9" strokeWidth="22" strokeLinejoin="round" />
        <circle className="halo" cx="256" cy="256" r="84" fill="url(#argus-glow)" />
        <g fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="24">
          <path d="M211.00 202.38A70 70 0 0 1 301.00 202.38" />
          <path d="M324.94 243.84A70 70 0 0 1 279.94 321.78" />
          <path d="M232.06 321.78A70 70 0 0 1 187.06 243.84" strokeOpacity=".25" />
        </g>
        <circle className="pupil" cx="256" cy="256" r="32" fill="currentColor" />
      </g>
    </svg>
  );
}
