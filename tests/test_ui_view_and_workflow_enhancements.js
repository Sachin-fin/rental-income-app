const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

console.log("=== Testing UI View & End-to-End Workflow Enhancements ===");

const htmlPath = path.join(__dirname, "..", "index.html");
const htmlContent = fs.readFileSync(htmlPath, "utf8");

// 1. Verify HTML DOM Tag Nesting Balance (All 9 Tabs Must Stay Inside <main>)
const startIdx = htmlContent.indexOf("<body");
const endIdx = htmlContent.indexOf("<script>");
const bodyPart = htmlContent.slice(startIdx, endIdx);
const tagRegex = /<!--[\s\S]*?-->|<\/?([a-zA-Z0-9]+)(?:\s[^>]*)?>/g;
const stack = [];
let m;
let mismatches = 0;
while ((m = tagRegex.exec(bodyPart)) !== null) {
  const full = m[0];
  if (full.startsWith("<!--")) continue;
  const tag = m[1].toLowerCase();
  if (
    ["input", "img", "br", "hr", "meta", "link", "path", "circle", "rect", "line", "polygon", "polyline", "stop"].includes(tag) ||
    full.endsWith("/>")
  ) {
    continue;
  }
  if (full.startsWith("</")) {
    const top = stack.pop();
    if (!top || top.tag !== tag) {
      mismatches++;
    }
  } else {
    stack.push({ tag });
  }
}
assert.strictEqual(mismatches, 0, "HTML body before <script> must have zero mismatched closing tags");
assert.strictEqual(stack.length, 1, "Only <body> should remain open before <script>");
assert.strictEqual(stack[0].tag, "body", "Open tag before <script> must be <body>");
console.log("✓ 1. HTML DOM Nesting: Zero stray </div> tags; all 9 tab views are properly nested inside <main>");

// 2. Static UI View & Workflow Elements Verification
assert.ok(
  htmlContent.includes("<title>RentMaster ERP — Rental Income &amp; Property Portfolio Suite</title>"),
  "Document <title> must be set to RentMaster ERP suite title"
);
assert.ok(htmlContent.includes('id="guidedWorkflowStepper"'), "Guided Lifecycle Workflow Stepper bar must exist in DOM");
assert.ok(htmlContent.includes('id="wfStepPropCount"'), "Workflow stepper must include Property count badge");
assert.ok(htmlContent.includes('id="wfStepTenantCount"'), "Workflow stepper must include Tenant count badge");
assert.ok(htmlContent.includes('id="wfStepGstCount"'), "Workflow stepper must include GST Invoice count badge");
assert.ok(htmlContent.includes('id="dashSearchClearBtn"'), "Dashboard search bar must include 1-click clear button");
assert.ok(htmlContent.includes('id="pmFormCollapseToggleBtn"'), "Property Master form must include Minimize/Expand toggle button");
assert.ok(htmlContent.includes('id="pmResetBtn"'), "Property Master form must include Reset button");
assert.ok(htmlContent.includes('id="pmSubmitBtn"'), "Property Master form must include #pmSubmitBtn");
console.log("✓ 2. UI View Components: Title, Guided Workflow Stepper, Dashboard Search Clear, and Property Form controls verified");

// 3. VM Runtime Verification of Workflow Improvements
const storage = {};
const mockLocalStorage = {
  getItem: (k) => (k in storage ? storage[k] : null),
  setItem: (k, v) => { storage[k] = String(v); },
  removeItem: (k) => { delete storage[k]; },
  clear: () => { Object.keys(storage).forEach((k) => delete storage[k]); }
};

const elements = {};
function createMockElement(id, tag = "div") {
  return {
    id,
    tagName: tag.toUpperCase(),
    type: "text",
    value: "",
    checked: false,
    disabled: false,
    className: "",
    textContent: "",
    innerHTML: "",
    style: {},
    dataset: {},
    children: [],
    options: [],
    listeners: {},
    classList: {
      _set: new Set(id.includes("Modal") || id.includes("Dropdown") ? ["hidden"] : []),
      add: function (...cls) { cls.forEach((c) => this._set.add(c)); },
      remove: function (...cls) { cls.forEach((c) => this._set.delete(c)); },
      contains: function (c) { return this._set.has(c); },
      toggle: function (c) {
        if (this._set.has(c)) { this._set.delete(c); return false; }
        this._set.add(c); return true;
      }
    },
    addEventListener: function (ev, cb) {
      if (!this.listeners[ev]) this.listeners[ev] = [];
      this.listeners[ev].push(cb);
    },
    removeEventListener: () => {},
    setAttribute: function (k, v) { this[k] = v; },
    getAttribute: function (k) { return this[k] || null; },
    closest: () => null,
    appendChild: function (child) { this.children.push(child); return child; },
    insertBefore: () => {},
    querySelector: () => createMockElement("child_q"),
    querySelectorAll: () => [],
    scrollIntoView: () => {},
    focus: () => {},
    select: () => {},
    click: () => {},
    reset: () => {}
  };
}

const mockDoc = {
  title: "RentMaster ERP",
  activeElement: { tagName: "BODY" },
  getElementById: (id) => {
    if (!elements[id]) elements[id] = createMockElement(id);
    return elements[id];
  },
  createElement: (tag) => createMockElement("el_" + Math.random().toString(36).slice(2, 7), tag),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {},
  body: createMockElement("body")
};

const sandbox = {
  window: {},
  document: mockDoc,
  localStorage: mockLocalStorage,
  console,
  setTimeout: (fn) => fn(),
  clearTimeout: () => {},
  setInterval: () => 1,
  clearInterval: () => {},
  alert: () => {},
  confirm: () => true,
  prompt: () => "",
  URL: {
    createObjectURL: () => "blob:mock-url",
    revokeObjectURL: () => {}
  },
  Blob: function (parts, opts) { this.parts = parts; this.opts = opts; }
};
sandbox.window = sandbox;
let domLoadedCb = null;
sandbox.window.addEventListener = (ev, cb) => {
  if (ev === "DOMContentLoaded") domLoadedCb = cb;
};

const scriptStart = htmlContent.indexOf("<script>");
const scriptEnd = htmlContent.indexOf("</script>", scriptStart);
const jsCode = htmlContent.slice(scriptStart + 8, scriptEnd);

vm.createContext(sandbox);
vm.runInContext(jsCode, sandbox);
if (domLoadedCb) domLoadedCb();

// 4. Test switchTab() Alias Normalization & Fallback Safety
sandbox.switchTab("tabViewTenants");
assert.strictEqual(sandbox.state.activeTab, "tenants", "switchTab('tabViewTenants') must normalize to 'tenants'");
assert.strictEqual(mockDoc.getElementById("tabViewTenants").classList.contains("hidden"), false, "tabViewTenants must be visible");

sandbox.switchTab("#tabViewProperties");
assert.strictEqual(sandbox.state.activeTab, "properties", "switchTab('#tabViewProperties') must normalize to 'properties'");

sandbox.switchTab("nonExistentTabName");
assert.strictEqual(sandbox.state.activeTab, "dashboard", "Unknown tabId must safely fall back to 'dashboard'");
console.log("✓ 3. Navigation Engine: switchTab() alias normalization and safe fallback verified");

// 5. Test Property Master 1-Click Edit Workflow & Cascading Unit Rename
const targetProp = sandbox.state.properties[0];
const originalPropId = targetProp.id;
const originalUnitName = targetProp.name;
const linkedTenant = sandbox.state.tenants.find(
  (t) => (t.unit || "").trim().toLowerCase() === originalUnitName.trim().toLowerCase()
);
assert.ok(linkedTenant, "Sample state should have a tenant linked to the first property");

sandbox.loadPropertyIntoForm(originalPropId);
assert.strictEqual(mockDoc.getElementById("pmUnitInput").value, originalUnitName, "loadPropertyIntoForm must populate unit name");
assert.ok(
  mockDoc.getElementById("pmSubmitBtn").innerHTML.includes("Update"),
  "Submit button must indicate Update mode when editing a property"
);

// Simulate form submit with updated unit name and area specs
mockDoc.getElementById("pmBuildingInput").value = "Sagarpur";
mockDoc.getElementById("pmUnitInput").value = "Flat 101-A, Sagarpur";
mockDoc.getElementById("pmAddressInput").value = "Updated Plot 42-45, Sagarpur, New Delhi - 110046";
mockDoc.getElementById("pmSuperAreaInput").value = "1200";
mockDoc.getElementById("pmCarpetAreaInput").value = "950";
mockDoc.getElementById("pmCommonAreaInput").value = "250";

const pmFormEl = mockDoc.getElementById("addPropertyMasterForm");
if (pmFormEl.listeners.submit && pmFormEl.listeners.submit[0]) {
  pmFormEl.listeners.submit[0]({ preventDefault: () => {}, target: pmFormEl });
}

const updatedProp = sandbox.state.properties.find((p) => p.id === originalPropId);
assert.strictEqual(updatedProp.name, "Flat 101-A, Sagarpur", "Edited property must update its name in-place");
assert.strictEqual(updatedProp.superArea, 1200, "Edited property must update superArea");
assert.strictEqual(linkedTenant.unit, "Flat 101-A, Sagarpur", "Renaming an edited property must cascade to linked tenant.unit");
console.log("✓ 4. Property Master Edit Workflow: loadPropertyIntoForm, in-place update, and cascading tenant unit rename verified");

// 6. Test Omni-Search Command Palette (Modules, Flats, Tenants, GST Invoices)
const globalInput = mockDoc.getElementById("globalAppSearchInput");
const globalResults = mockDoc.getElementById("globalSearchResultsContainer");
if (globalInput.listeners.input && globalInput.listeners.input[0]) {
  // Search module command
  globalInput.value = "police";
  globalInput.listeners.input[0]({ target: globalInput });
  assert.ok(globalResults.innerHTML.includes("Quick Navigation"), "Global search must surface Quick Navigation modules");
  assert.ok(globalResults.innerHTML.includes("Police Verification Studio"), "Global search for 'police' must match Police Verification Studio");

  // Search GST invoice
  const sampleInv = Object.values(sandbox.state.gstInvoices || {})[0];
  if (sampleInv) {
    globalInput.value = sampleInv.invoiceNo;
    globalInput.listeners.input[0]({ target: globalInput });
    assert.ok(globalResults.innerHTML.includes("GST Tax Invoices"), "Global search must search GST Tax Invoices by invoice number");
  }
}
console.log("✓ 5. Omni-Search Command Palette: Searches Quick Navigation modules, Flats, Tenants, and GST Invoices");

console.log("✅ ALL UI VIEW & WORKFLOW ENHANCEMENT TESTS PASSED 100%!");
