try {
  const savedTheme = localStorage.getItem("bilimusic-theme");
  if (savedTheme === "dark") document.documentElement.dataset.theme = "dark";

  const fontChoices = ["system", "mi-sans", "harmonyos", "oppo-sans", "vivo-sans"];
  const migrated = localStorage.getItem("bilimusic-font-choice-migrated-v3");
  const savedFont = localStorage.getItem("bilimusic-font-choice");
  let activeFont;
  if (!migrated) {
    // 首次升级到多字重字体时应用一次 MiSans，之后尊重用户在设置页的选择。
    activeFont = "mi-sans";
    try {
      localStorage.setItem("bilimusic-font-choice", activeFont);
      localStorage.setItem("bilimusic-font-choice-migrated-v3", "1");
    } catch {}
  } else {
    activeFont = fontChoices.includes(savedFont) ? savedFont : "mi-sans";
  }
  if (activeFont !== "system") {
    document.documentElement.dataset.font = activeFont;
  }

  const fontScales = ["small", "standard", "large", "xlarge"];
  const savedScale = localStorage.getItem("bilimusic-font-scale");
  if (fontScales.includes(savedScale) && savedScale !== "standard") {
    document.documentElement.dataset.fontScale = savedScale;
  }
} catch {}
