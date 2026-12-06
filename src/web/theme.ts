/**
 * The theme button, shared by the tool and the generated rule pages, which load only this file.
 * The inline script in each page's head sets the starting theme before first paint; this shows
 * the button, saves the reader's choice, and follows the system setting until there is one.
 */

const THEME_KEY = "humanizer-theme";
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function savedTheme(): string | null {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

const toggle = document.getElementById("theme-toggle");
if (toggle) {
  toggle.hidden = false;
  toggle.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Storage is off (private mode, policy): the choice lasts for this page only.
    }
  });
}

darkQuery.addEventListener("change", () => {
  const saved = savedTheme();
  if (saved === "light" || saved === "dark") return;
  document.documentElement.dataset.theme = darkQuery.matches ? "dark" : "light";
});
