try {
  const savedTheme = localStorage.getItem("bilimusic-theme");
  if (savedTheme === "dark") document.documentElement.dataset.theme = "dark";

  const fontChoices = ["system", "mi-lanting", "wenkai", "serif", "neo-xihei"];
  const migrated = localStorage.getItem("bilimusic-font-choice-migrated-v2");
  const savedFont = localStorage.getItem("bilimusic-font-choice");
  let activeFont;
  if (!migrated) {
    // 首次升级到内置小米兰亭时应用一次，之后尊重用户在设置页的选择。
    activeFont = "mi-lanting";
    try {
      localStorage.setItem("bilimusic-font-choice", activeFont);
      localStorage.setItem("bilimusic-font-choice-migrated-v2", "1");
    } catch {}
  } else {
    activeFont = fontChoices.includes(savedFont) ? savedFont : "mi-lanting";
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
