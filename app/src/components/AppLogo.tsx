// v1.0 ｜ 2026-12-14 ｜ 顶栏品牌标：几何取自应用图标，颜色随主题反转，绿点恒定

export function AppLogo({ className = "" }: { className?: string }) {
  return (
    <svg className={`app-logo ${className}`.trim()} viewBox="0 0 512 512" aria-hidden="true">
      <rect className="app-logo-tile" width="512" height="512" rx="108" />
      <circle className="app-logo-ring" cx="256" cy="256" r="170.5" />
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
