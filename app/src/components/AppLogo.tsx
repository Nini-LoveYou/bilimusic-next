// v1.1 ｜ 2026-12-14 ｜ 去掉底色和细环，viewBox 收紧到声波本体，线条色随主题反转

export function AppLogo({ className = "" }: { className?: string }) {
  return (
    <svg className={`app-logo ${className}`.trim()} viewBox="108 108 296 296" aria-hidden="true">
      <g className="app-logo-bars">
        <rect x="128" y="222" width="20" height="68" rx="10" />
        <rect x="164" y="193" width="20" height="126" rx="10" />
        <rect x="200" y="153" width="20" height="206" rx="10" />
        <rect x="236" y="181" width="20" height="150" rx="10" />
        <rect x="272" y="125" width="20" height="262" rx="10" />
        <rect x="308" y="169" width="20" height="174" rx="10" />
        <rect x="344" y="204" width="20" height="104" rx="10" />
      </g>
      <circle className="app-logo-dot" cx="383.5" cy="138.5" r="12" />
    </svg>
  );
}
