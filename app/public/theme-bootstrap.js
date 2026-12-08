try {
  const savedTheme = localStorage.getItem("bilimusic-theme");
  if (savedTheme === "dark") document.documentElement.dataset.theme = "dark";

  const fontChoices = ["system", "wenkai", "serif", "neo-xihei"];
  const savedFont = localStorage.getItem("bilimusic-font-choice");
  if (fontChoices.includes(savedFont) && savedFont !== "system") {
    document.documentElement.dataset.font = savedFont;
  }

  const fontScales = ["small", "standard", "large", "xlarge"];
  const savedScale = localStorage.getItem("bilimusic-font-scale");
  if (fontScales.includes(savedScale) && savedScale !== "standard") {
    document.documentElement.dataset.fontScale = savedScale;
  }
} catch {}
