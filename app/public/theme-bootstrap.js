try {
  const saved = localStorage.getItem("bilimusic-theme");
  if (saved === "dark") document.documentElement.dataset.theme = "dark";
} catch {}
