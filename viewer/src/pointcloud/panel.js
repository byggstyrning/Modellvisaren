/**
 * The layers panel, behind the stacked sheets on the rail (shown once a model
 * or a point cloud is open): each IFC model shown or hidden, each point cloud
 * shown or hidden, and how the points are coloured and how big they are drawn.
 * Built like the filter panel (src/filter-panel.js), in the viewer's own
 * elements (src/markup.js).
 *
 * `models()` gives the open IFC models, `[{ id, name, shown }]`;
 * `setModelVisible(id, on)` and `setVisible(id, on)` (a cloud) are the viewer's
 * own, so a model hidden here is hidden the way the library's setModelVisible
 * hides it.
 */

export function createCloudPanel({ $, t, pointClouds, models = () => [], setModelVisible = () => {}, setVisible, closeOthers }) {
  const toggle = $("cloud-toggle");
  const panel = $("cloud");
  const mode = $("cloud-mode");
  const size = $("cloud-size");
  const modelSection = $("layer-models");
  const modelList = $("layer-model-list");
  const cloudSection = $("layer-clouds");
  const list = $("cloud-list");
  const colourSection = $("cloud-colour");
  const sizeSection = $("cloud-size-section");
  toggle.title = t("Visa/dölj modeller och punktmoln", "Show/hide models and point clouds");
  $("cloud-title").textContent = t("Lager", "Layers");
  $("layer-models-title").textContent = t("Modeller", "Models");
  $("cloud-list-title").textContent = t("Punktmoln", "Point clouds");
  $("cloud-colour-title").textContent = t("Färg", "Colour");
  $("cloud-size-title").textContent = t("Punktstorlek", "Point size");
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

  /** One row: a checkbox and the name, `title` on hover. */
  function row(name, title, checked, change) {
    const label = document.createElement("label");
    label.className = "mv-filter-row";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = checked;
    box.addEventListener("change", () => change(box.checked));
    const text = document.createElement("span");
    text.className = "mv-filter-name";
    text.textContent = name;
    text.title = title;
    label.append(box, text);
    return label;
  }

  function refresh() {
    const ifcs = models();
    const clouds = [...pointClouds.clouds.values()];
    const any = ifcs.length + clouds.length > 0;
    toggle.hidden = !any;
    if (!any) {
      open(false);
    }
    modelSection.hidden = ifcs.length === 0;
    cloudSection.hidden = clouds.length === 0;
    colourSection.hidden = clouds.length === 0;
    sizeSection.hidden = clouds.length === 0;
    const style = pointClouds.style;
    mode.value = style.mode;
    size.value = String(Math.round(style.size * 100));
    modelList.replaceChildren(...ifcs.map((model) => row(model.name, model.name, model.shown, (on) => setModelVisible(model.id, on))));
    list.replaceChildren(...clouds.map((cloud) => row(
      cloud.name,
      `${cloud.name}\n${cloud.header.points.toLocaleString()} ${t("punkter", "points")}`
        + (cloud.header.preview ? `\n${t("förhandsvisning: hela molnet byggs", "preview: the whole cloud is being built")}` : ""),
      cloud.visible,
      (on) => setVisible(cloud.id, on),
    )));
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
