(() => {
  const root = document.getElementById("app") as HTMLDivElement;

  window.spike.info().then((info) => {
    renderSkeleton(root, info);
    root
      .querySelector('[data-action="collapse"]')
      ?.addEventListener("click", () => window.close());
    root
      .querySelector('[data-action="quit"]')
      ?.addEventListener("click", () => window.spike.quit());
  });
})();
