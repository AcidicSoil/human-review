(() => {
  window.hrCopyContent = (value, title = "Copy content", buttonText = "⧉ Content") => {
    const controls = document.createElement("span");
    controls.className = "record-copy-controls";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "note-copy note-copy-content";
    button.textContent = buttonText;
    button.title = title;
    button.setAttribute("aria-label", title);
    const feedback = document.createElement("small");
    feedback.setAttribute("role", "status");
    const fallback = document.createElement("textarea");
    fallback.className = "record-copy-fallback";
    fallback.readOnly = true;
    fallback.hidden = true;
    fallback.setAttribute("aria-label", "Manual copy text");
    button.onclick = async () => {
      let text;
      try {
        text = typeof value === "function" ? await value() : value;
      } catch (error) {
        feedback.textContent = "Could not read content: " + error.message;
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        fallback.hidden = true;
        feedback.textContent = "Content copied";
      } catch {
        feedback.textContent = "Clipboard denied. Copy the selected text manually.";
        fallback.hidden = false;
        fallback.value = text;
        fallback.focus();
        fallback.select();
      }
    };
    controls.append(button, feedback, fallback);
    return controls;
  };
})();
