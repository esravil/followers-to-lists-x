(async () => {
  if (!window.ASSIGNMENTS || typeof window.ASSIGNMENTS !== "object") {
    console.error("Please set window.ASSIGNMENTS first (paste your assignments.json).");
    return;
  }

  // ------------ helpers ------------
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const timeout = (ms, msg) => new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms));

  // Find by visible text (contains)
  function findByText(selector, text) {
    const els = Array.from(document.querySelectorAll(selector));
    return els.find(el => (el.textContent || "").trim().toLowerCase().includes(text.toLowerCase()));
  }

  // Find anchor/button by exact label text (robust)
  function findClickableByText(text) {
    const all = Array.from(document.querySelectorAll('a,button,[role="button"]'));
    return all.find(el => (el.textContent || "").trim() === text);
  }

  async function waitFor(selOrFn, ms = 8000) {
    const start = performance.now();
    for (;;) {
      const out = (typeof selOrFn === "function") ? selOrFn() : document.querySelector(selOrFn);
      if (out) return out;
      if (performance.now() - start > ms) throw new Error("waitFor timeout: " + selOrFn);
      await sleep(120);
    }
  }

  function typeInto(el, value) {
    el.focus();
    el.value = "";
    el.dispatchEvent(new InputEvent("input", { bubbles: true }));
    for (const ch of value.split("")) {
      el.value += ch;
      el.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }
  }

  async function ensureOverviewOn() {
    // Look for the toggle labeled "Overview"
    // Strategy: find a label/span with text "Overview" then locate a nearby input[type=checkbox]
    const label = findByText("label,div,span", "Overview");
    if (!label) {
      console.warn("Overview label not found; maybe already visible or different UI.");
      return;
    }
    const root = label.closest('div') || document;
    const checkbox = root.querySelector('input[type="checkbox"][role="switch"]') ||
                     document.querySelector('input[type="checkbox"][role="switch"]');
    if (!checkbox) {
      console.warn("Overview toggle switch not located.");
      return;
    }
    if (!checkbox.checked) {
      checkbox.click();
      await sleep(400);
    }
  }

  function collectEditListButtons() {
    // After Overview is on, each list card should have an "Edit List" anchor/button
    const btns = Array.from(document.querySelectorAll('a,button,[role="button"]'))
      .filter(el => (el.textContent || "").trim() === "Edit List");
    return btns;
  }

  function getOpenModal() {
    // Try role=dialog or the highest z-index modal container
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
    if (dialogs.length) return dialogs[dialogs.length - 1];
    // Fallback: any big overlay container
    const overlays = Array.from(document.querySelectorAll('div[aria-modal="true"], .ReactModal__Content'));
    return overlays[overlays.length - 1] || null;
  }

  function readListNameFromModal(modal) {
    // Strategies:
    // 1) find a heading-like element that isn't "Edit List" and is prominent
    const candidates = Array.from(modal.querySelectorAll('[role="heading"], h1, h2, h3, [data-testid]'))
      .map(el => (el.textContent || "").trim())
      .filter(t => t && !/^edit list$/i.test(t) && !/manage members/i.test(t) && !/suggested/i.test(t));
    if (candidates[0]) return candidates[0];

    // 2) look for an input field with current name
    const nameInput = Array.from(modal.querySelectorAll('input, textarea'))
      .find(el => /name/i.test(el.getAttribute("aria-label") || "") || /name/i.test(el.getAttribute("placeholder") || ""));
    if (nameInput && nameInput.value) return nameInput.value.trim();

    // 3) as last resort, try to derive from URL (…/i/lists/{id}/info), then find any visible title near top
    return null;
  }

  async function gotoManageMembers(modal) {
    let tab = findByText('a[role="tab"], a, button', "Manage members");
    if (!tab) tab = findClickableByText("Manage members");
    if (!tab) {
      // Sometimes it's a pivot link with data-testid="pivot"
      tab = Array.from(modal.querySelectorAll('[data-testid="pivot"], a, button'))
        .find(el => /manage members/i.test((el.textContent||"")));
    }
    if (!tab) throw new Error("Manage members tab not found.");
    tab.click();
    await sleep(500);
    // Wait for Members tab to be selected
    await waitFor(() => findByText('a[role="tab"][aria-selected="true"], a[role="tab"]', "Members"), 8000);
  }

  async function selectSuggested(modal) {
    // Click the "Suggested" tab
    let sug = findByText('a[role="tab"], a, button', "Suggested");
    if (!sug) {
      // sometimes it's not a tab yet; try nearby presentation container
      sug = Array.from(modal.querySelectorAll('a[role="tab"], a, button')).find(el => /suggested/i.test((el.textContent||"")));
    }
    if (sug) {
      sug.click();
      await sleep(400);
    }
  }

  function findSearchInput(modal) {
    // Look for input with placeholder "Search people" (from your markup)
    let input = modal.querySelector('input[placeholder="Search people"]');
    if (input) return input;
    // Fallback: combobox with aria-label "Search query"
    input = modal.querySelector('input[role="combobox"][aria-label="Search query"]');
    if (input) return input;
    // Last resort: any text input in the Suggested area
    const candidates = Array.from(modal.querySelectorAll('input[type="text"]'));
    return candidates[0] || null;
  }

  async function addHandle(modal, handle) {
    const input = findSearchInput(modal);
    if (!input) throw new Error("Search input not found.");
    // Clear + type
    input.focus();
    input.value = "";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    typeInto(input, handle);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    await sleep(900);

    // Wait for a result row containing the handle (exact @match preferred)
    let row;
    const rows = Array.from(modal.querySelectorAll('[data-testid="UserCell"], [role="listitem"], div')).filter(
      el => (el.textContent || "").toLowerCase().includes(handle.toLowerCase())
    );
    row = rows[0];
    if (!row) {
      console.warn(`No result matched for ${handle}. Skipping.`);
      return false;
    }

    // Find an "Add" button within the row; if already added, button may say "Added" or show a check.
    let addBtn = Array.from(row.querySelectorAll('button,[role="button"],a'))
      .find(el => /add\b/i.test((el.textContent || "")) || /add/i.test(el.getAttribute("aria-label") || ""));
    if (!addBtn) {
      // Sometimes it's a plus toggle with no text; pick the last button in the row as a guess
      const btns = Array.from(row.querySelectorAll('button,[role="button"],a'));
      addBtn = btns.reverse().find(b => !/remove|added|following/i.test((b.textContent||"")));
    }

    if (!addBtn) {
      console.warn(`Couldn't find an Add button for ${handle} (maybe already member).`);
      return false;
    }

    addBtn.click();
    await sleep(700);

    // Optional: basic confirmation
    const nowAdded = /added|remove/i.test((addBtn.textContent || "")) || addBtn.getAttribute("aria-pressed") === "true";
    return !!nowAdded;
  }

  async function processList(editBtn) {
    editBtn.scrollIntoView({ block: "center" });
    editBtn.click();
    await sleep(400);

    const modal = await waitFor(() => getOpenModal(), 8000);
    const listName = readListNameFromModal(modal) || (() => {
      // backup: try to read name near the top of modal
      const topText = (modal.textContent || "").trim().split("\n").map(s => s.trim()).filter(Boolean)[0] || "";
      return topText && !/^edit list$/i.test(topText) ? topText : null;
    })();

    if (!listName) {
      console.warn("List name not detected for this modal. Skipping.");
      // Try to close modal (Esc)
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await sleep(250);
      return;
    }

    const canonicalName = Object.keys(window.ASSIGNMENTS).find(n => n.toLowerCase() === listName.toLowerCase());
    if (!canonicalName) {
      console.log(`No assignments for list "${listName}" — closing.`);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await sleep(250);
      return;
    }

    // Go to Manage members → Suggested
    await gotoManageMembers(modal);
    await selectSuggested(modal);

    const handles = window.ASSIGNMENTS[canonicalName] || [];
    console.log(`[${canonicalName}] adding ${handles.length} members...`);

    for (const h of handles) {
      try {
        const ok = await addHandle(modal, h);
        console.log(ok ? `  + ${h}` : `  ~ ${h} (maybe already member)`);
        await sleep(650); // gentle pacing
      } catch (e) {
        console.warn(`  ! ${h} failed:`, e.message);
      }
    }

    // Close modal (Esc)
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(300);
  }

  // ------------ run ------------
  await ensureOverviewOn();
  await sleep(400);

  let buttons = collectEditListButtons();
  if (!buttons.length) {
    console.warn('No "Edit List" buttons found. Ensure the Lists column is visible and Overview is ON.');
    return;
  }

  // Process each list (one modal at a time)
  for (const btn of buttons) {
    await processList(btn);
    await sleep(500);
  }

  console.log("All done.");
})();
