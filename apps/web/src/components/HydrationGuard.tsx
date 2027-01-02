// Bitdefender's browser extension injects bis_* attributes (bis_skin_checked, etc.)
// into every element before React hydrates, so React logs a false hydration-mismatch
// for each node. Two layers, both active as soon as this script runs in the DOM:
// 1. Strip any bis_* attribute as soon as it appears (MutationObserver) so the
//    client DOM matches the server HTML when React's diff runs.
// 2. Filter the remaining mismatch message in console.error as a fallback.
const BIS_GUARD_SCRIPT = `
(function () {
  function strip(el) {
    if (!el || el.nodeType !== 1 || !el.attributes) return;
    for (var i = el.attributes.length - 1; i >= 0; i--) {
      var name = el.attributes[i].name;
      if (name && name.indexOf("bis_") === 0) el.removeAttribute(name);
    }
  }
  function walk(root) {
    if (!root || root.nodeType !== 1) return;
    strip(root);
    if (!root.querySelectorAll) return;
    var nodes = root.querySelectorAll("*");
    for (var i = 0; i < nodes.length; i++) strip(nodes[i]);
  }
  var observer = new MutationObserver(function (mutations) {
    for (var i = 0; i < mutations.length; i++) {
      var m = mutations[i];
      if (m.type === "attributes" && m.attributeName && m.attributeName.indexOf("bis_") === 0) {
        strip(m.target);
      } else if (m.addedNodes) {
        for (var j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
      }
    }
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true });

  if (typeof console !== "undefined" && console.error) {
    var orig = console.error.bind(console);
    console.error = function () {
      var args = Array.prototype.slice.call(arguments);
      var first = args[0];
      if (
        typeof first === "string" &&
        first.indexOf("hydrated but some attributes") !== -1 &&
        args.some(function (a) { return typeof a === "string" && a.indexOf("bis_") !== -1; })
      ) {
        return;
      }
      orig.apply(console, args);
    };
  }
})();
`;

export default function HydrationGuard() {
  return <script dangerouslySetInnerHTML={{ __html: BIS_GUARD_SCRIPT }} />;
}
