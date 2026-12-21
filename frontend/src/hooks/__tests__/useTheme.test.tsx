import { renderHook, act } from "@testing-library/react";
import { ThemeProvider, useTheme, type Theme } from "../useTheme";

const STORAGE_KEY = "amana-theme-preference";

type ChangeListener = (event: MediaQueryListEvent) => void;

let osPrefersDark: boolean;
let osListeners: Set<ChangeListener>;

/** Simulates the user switching the OS theme while the app is open. */
function changeOsTheme(theme: "light" | "dark") {
  osPrefersDark = theme === "dark";
  act(() => {
    osListeners.forEach((listener) =>
      listener({ matches: osPrefersDark } as MediaQueryListEvent),
    );
  });
}

function renderTheme(stored?: Theme) {
  if (stored) localStorage.setItem(STORAGE_KEY, stored);
  return renderHook(() => useTheme(), { wrapper: ThemeProvider });
}

describe("useTheme", () => {
  const html = document.documentElement;

  beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
    html.className = "";
    osPrefersDark = false;
    osListeners = new Set();
    // jsdom ships no matchMedia; ThemeProvider subscribes to the OS theme.
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: osPrefersDark,
        media: query,
        addEventListener: (_type: string, listener: ChangeListener) =>
          osListeners.add(listener),
        removeEventListener: (_type: string, listener: ChangeListener) =>
          osListeners.delete(listener),
      }),
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  describe("initial theme", () => {
    it.each(["light", "dark"] as const)(
      "follows a %s OS when nothing is stored",
      (osTheme) => {
        osPrefersDark = osTheme === "dark";
        const { result } = renderTheme();

        expect(result.current.themePreference).toBe("system");
        expect(result.current.resolvedTheme).toBe(osTheme);
        expect(result.current.isPreviewing).toBe(false);
        expect(html).toHaveClass(osTheme);
      },
    );

    it("prefers the stored theme over the OS theme", () => {
      osPrefersDark = true;
      const { result } = renderTheme("light");

      expect(result.current.themePreference).toBe("light");
      expect(result.current.resolvedTheme).toBe("light");
      expect(html).toHaveClass("light");
      expect(html).not.toHaveClass("dark");
    });
  });

  describe("setTheme", () => {
    it("applies and persists the theme, keeping unrelated <html> classes", () => {
      html.classList.add("font-sans");
      const { result } = renderTheme("light");

      act(() => result.current.setTheme("dark"));

      expect(result.current.themePreference).toBe("dark");
      expect(result.current.resolvedTheme).toBe("dark");
      expect(localStorage.getItem(STORAGE_KEY)).toBe("dark");
      expect(html).toHaveClass("dark", "font-sans");
      expect(html).not.toHaveClass("light");
    });

    it("keeps the transition class for 250ms only", () => {
      const { result } = renderTheme("light");

      act(() => result.current.setTheme("dark"));
      act(() => {
        jest.advanceTimersByTime(249);
      });
      expect(html).toHaveClass("theme-transition");

      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(html).not.toHaveClass("theme-transition");
      expect(html).toHaveClass("dark");
    });

    it("still applies the theme for the session when persisting it fails", () => {
      const { result } = renderTheme("light");
      jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });

      act(() => {
        expect(() => result.current.setTheme("dark")).toThrow(
          "QuotaExceededError",
        );
      });

      expect(result.current.resolvedTheme).toBe("dark");
      expect(html).toHaveClass("dark");
      expect(localStorage.getItem(STORAGE_KEY)).toBe("light");
    });
  });

  describe("OS theme changes", () => {
    it("are followed live while the preference is system", () => {
      const { result } = renderTheme("system");
      expect(result.current.resolvedTheme).toBe("light");

      changeOsTheme("dark");

      expect(result.current.resolvedTheme).toBe("dark");
      expect(html).toHaveClass("dark");
    });

    it("do not override an explicit preference but apply on switching to system", () => {
      const { result } = renderTheme("light");

      changeOsTheme("dark");
      expect(result.current.resolvedTheme).toBe("light");

      act(() => result.current.setTheme("system"));
      expect(result.current.resolvedTheme).toBe("dark");
    });

    it("are no longer listened to after unmount", () => {
      const { unmount } = renderTheme();
      expect(osListeners.size).toBe(1);

      unmount();

      expect(osListeners.size).toBe(0);
    });
  });

  describe("preview", () => {
    it("applies temporarily without changing or persisting the preference", () => {
      const { result } = renderTheme("light");

      act(() => result.current.previewTheme("dark"));

      expect(result.current.isPreviewing).toBe(true);
      expect(result.current.resolvedTheme).toBe("dark");
      expect(result.current.themePreference).toBe("light");
      expect(localStorage.getItem(STORAGE_KEY)).toBe("light");
      expect(html).toHaveClass("dark");

      act(() => result.current.clearThemePreview());

      expect(result.current.isPreviewing).toBe(false);
      expect(result.current.resolvedTheme).toBe("light");
      expect(html).toHaveClass("light");
    });

    it("of system resolves to the OS theme, not the committed one", () => {
      osPrefersDark = true;
      const { result } = renderTheme("light");

      act(() => result.current.previewTheme("system"));

      expect(result.current.resolvedTheme).toBe("dark");
      expect(result.current.themePreference).toBe("light");
    });

    it("ends when a theme is committed", () => {
      const { result } = renderTheme("light");

      act(() => result.current.previewTheme("dark"));
      act(() => result.current.setTheme("light"));

      expect(result.current.isPreviewing).toBe(false);
      expect(result.current.resolvedTheme).toBe("light");
    });

    it("can be cleared when none is active", () => {
      const { result } = renderTheme("dark");

      act(() => result.current.clearThemePreview());

      expect(result.current.isPreviewing).toBe(false);
      expect(result.current.resolvedTheme).toBe("dark");
    });
  });

  it("falls back to an inert dark theme outside the provider", () => {
    const { result } = renderHook(() => useTheme());

    act(() => {
      result.current.setTheme("light");
      result.current.previewTheme("light");
      result.current.clearThemePreview();
    });

    expect(result.current.resolvedTheme).toBe("dark");
    expect(result.current.themePreference).toBe("system");
    expect(result.current.isPreviewing).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(html).not.toHaveClass("light");
  });
});
