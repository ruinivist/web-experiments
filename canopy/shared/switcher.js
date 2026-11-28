(function () {
  const CANOPY_THEMES = [
    {
      id: "summer",
      label: "Summer Sky",
      subtitle: "Sunlit azure",
      route: "/summer",
      file: "summer.html",
      swatch: "linear-gradient(135deg, #0d228b 0%, #4778c2 100%)",
      glow: "rgba(110, 174, 255, 0.55)"
    },
    {
      id: "overcast",
      label: "Overcast Storm",
      subtitle: "Muted pre-storm",
      route: "/overcast",
      file: "overcast.html",
      swatch: "linear-gradient(135deg, #071a38 0%, #2f6196 100%)",
      glow: "rgba(82, 144, 210, 0.5)"
    },
    {
      id: "moonlit",
      label: "Moonlit Night",
      subtitle: "Starlit indigo",
      route: "/moonlit",
      file: "moonlit.html",
      swatch: "linear-gradient(135deg, #040a1d 0%, #274888 100%)",
      glow: "rgba(176, 208, 255, 0.5)"
    },
    {
      id: "snow",
      label: "Snow",
      subtitle: "Frosted winter",
      route: "/snow",
      file: "snow.html",
      swatch: "linear-gradient(135deg, #0a1836 0%, #8fb8e6 100%)",
      glow: "rgba(216, 236, 255, 0.55)"
    }
  ];

  function resolveActiveId() {
    const cleanPath = window.location.pathname.replace(/\/+$/, "").replace(/\.html$/, "");
    const pathMatch = CANOPY_THEMES.find((t) => cleanPath === t.route || cleanPath.endsWith("/" + t.id));
    if (pathMatch) return pathMatch.id;

    const bodyTheme = document.body && document.body.dataset.theme;
    if (bodyTheme && CANOPY_THEMES.some((t) => t.id === bodyTheme)) {
      return bodyTheme;
    }
    return CANOPY_THEMES[0].id;
  }

  function resolveHref(theme) {
    const isFileMode =
      window.location.protocol === "file:" || window.location.pathname.endsWith(".html");
    return isFileMode ? "./" + theme.file : theme.route;
  }

  function createSvg(paths, className) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("fill", "none");
    svg.setAttribute("aria-hidden", "true");
    if (className) svg.setAttribute("class", className);
    paths.forEach((d) => {
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", d);
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "1.6");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      svg.appendChild(path);
    });
    return svg;
  }

  function makeSwatch(theme) {
    const dot = document.createElement("span");
    dot.className = "canopy-swatch";
    dot.style.background = theme.swatch;
    dot.style.boxShadow = "0 0 10px " + theme.glow;
    dot.setAttribute("aria-hidden", "true");
    return dot;
  }

  function initSwitcher() {
    const activeId = resolveActiveId();
    const activeTheme = CANOPY_THEMES.find((t) => t.id === activeId) || CANOPY_THEMES[0];

    const root = document.createElement("nav");
    root.className = "canopy-switcher";
    root.setAttribute("aria-label", "Canopy theme switcher");

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "canopy-switcher-trigger";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", "canopy-switcher-menu");

    const label = document.createElement("span");
    label.className = "canopy-switcher-label";
    label.textContent = activeTheme.label;

    const chevron = createSvg(["M4 6l4 4 4-4"], "canopy-switcher-chevron");
    trigger.append(makeSwatch(activeTheme), label, chevron);

    const menu = document.createElement("div");
    menu.id = "canopy-switcher-menu";
    menu.className = "canopy-switcher-menu";
    menu.setAttribute("aria-hidden", "true");

    const heading = document.createElement("div");
    heading.className = "canopy-switcher-heading";
    heading.textContent = "Canopy Scene";

    const list = document.createElement("div");
    list.className = "canopy-switcher-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Canopy scenes");

    const optionEls = CANOPY_THEMES.map((theme) => {
      const isSelected = theme.id === activeTheme.id;
      const item = document.createElement("a");
      item.className = "canopy-switcher-option";
      item.href = resolveHref(theme);
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", isSelected ? "true" : "false");
      item.tabIndex = -1;

      const textWrap = document.createElement("span");
      textWrap.className = "canopy-switcher-option-text";

      const title = document.createElement("span");
      title.className = "canopy-switcher-option-title";
      title.textContent = theme.label;

      const sub = document.createElement("span");
      sub.className = "canopy-switcher-option-sub";
      sub.textContent = theme.subtitle;

      textWrap.append(title, sub);
      const check = createSvg(["M3.5 8.5l3 3 6-6.5"], "canopy-switcher-check");
      item.append(makeSwatch(theme), textWrap, check);

      item.addEventListener("click", function (e) {
        if (isSelected && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          setOpen(false);
        }
      });

      list.appendChild(item);
      return item;
    });

    menu.append(heading, list);
    root.append(trigger, menu);
    document.body.appendChild(root);

    let isOpen = false;

    function setOpen(nextOpen, focusIndex) {
      isOpen = nextOpen;
      root.classList.toggle("is-open", isOpen);
      trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
      menu.setAttribute("aria-hidden", isOpen ? "false" : "true");
      optionEls.forEach((el) => {
        el.tabIndex = isOpen ? 0 : -1;
      });
      if (isOpen && typeof focusIndex === "number" && optionEls[focusIndex]) {
        optionEls[focusIndex].focus();
      }
    }

    function activeIndex() {
      const idx = CANOPY_THEMES.findIndex((t) => t.id === activeTheme.id);
      return idx >= 0 ? idx : 0;
    }

    trigger.addEventListener("click", function () {
      setOpen(!isOpen);
    });

    trigger.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || ((e.key === "Enter" || e.key === " ") && !isOpen)) {
        e.preventDefault();
        setOpen(true, activeIndex());
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setOpen(true, optionEls.length - 1);
      }
    });

    menu.addEventListener("keydown", function (e) {
      const idx = optionEls.indexOf(document.activeElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = idx < 0 ? 0 : (idx + 1) % optionEls.length;
        optionEls[next].focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev = idx < 0 ? optionEls.length - 1 : (idx - 1 + optionEls.length) % optionEls.length;
        optionEls[prev].focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        optionEls[0].focus();
      } else if (e.key === "End") {
        e.preventDefault();
        optionEls[optionEls.length - 1].focus();
      } else if (e.key === " " && idx >= 0) {
        e.preventDefault();
        optionEls[idx].click();
      } else if (e.key === "Tab") {
        setOpen(false);
      }
    });

    document.addEventListener("click", function (e) {
      if (isOpen && !root.contains(e.target)) {
        setOpen(false);
      }
    });

    document.addEventListener("keydown", function (e) {
      if (isOpen && e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        trigger.focus();
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initSwitcher);
  } else {
    initSwitcher();
  }
})();
