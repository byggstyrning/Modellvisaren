/**
 * The point clouds' panel, behind the dots on the rail (shown once a cloud is
 * open): how the points are coloured, how big they are drawn, and each cloud
 * shown or hidden. Built like the filter panel (src/filter-panel.js), in the
 * viewer's own elements (src/markup.js).
 */

export function createCloudPanel({ $, t, pointClouds, setVisible, closeOthers }) {
  const toggle = $("cloud-toggle");
  const panel = $("cloud");
  const mode = $("cloud-mode");
  const size = $("cloud-size");
  const list = $("cloud-list");
  toggle.title = t("Punktmoln", "Point clouds");
  $("cloud-title").textContent = t("Punktmoln", "Point clouds");
  $("cloud-colour-title").textContent = t("Färg", "Colour");
  $("cloud-size-title").textContent = t("Punktstorlek", "Point size");
  $("cloud-list-title").textContent = t("Visa", "Show");
  const modes = [
    ["auto", t("Auto: skannerns färg, annars intensitet", "Auto: the scanner's colour, else intensity")],
    ["rgb", t("Färg", "Colour")],
    ["intensity", t("Intensitet", "Intensity")],
    ["height", t("Höjd", "Height")],
  ];
  for (const [value, label] of modes) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    mode.append(option);
  }
  mode.addEventListener("change", () => pointClouds.setStyle({ mode: mode.value }));
  size.addEventListener("input", () => pointClouds.setStyle({ size: Number(size.value) / 100 }));

  function open(on) {
    panel.hidden = !on;
    toggle.classList.toggle("on", on);
    if (on) {
      closeOthers?.();
    }
  }
  toggle.addEventListener("click", () => open(panel.hidden));

  function refresh() {
    const clouds = [...pointClouds.clouds.values()];
    toggle.hidden = clouds.length === 0;
    if (clouds.length === 0) {
      open(false);
    }
    const style = pointClouds.style;
    mode.value = style.mode;
    size.value = String(Math.round(style.size * 100));
    list.replaceChildren(...clouds.map((cloud) => {
      const row = document.createElement("label");
      row.className = "mv-filter-row";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = cloud.visible;
      box.addEventListener("change", () => setVisible(cloud.id, box.checked));
      const name = document.createElement("span");
      name.className = "mv-filter-name";
      name.textContent = cloud.name;
      name.title = `${cloud.name}\n${cloud.header.points.toLocaleString()} ${t("punkter", "points")}`
        + (cloud.header.preview ? `\n${t("förhandsvisning: hela molnet byggs", "preview: the whole cloud is being built")}` : "");
      row.append(box, name);
      return row;
    }));
  }
  refresh();
  return {
    refresh,
    close: () => open(false),
    get open() {
      return !panel.hidden;
    },
  };
}
