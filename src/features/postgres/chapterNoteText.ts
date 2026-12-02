export function readChapterNoteText(content = "") {
    if (!/[<&]/.test(content) || typeof document === "undefined") return content;
    const template = document.createElement("template");
    template.innerHTML = content;
    template.content.querySelectorAll("script, style, template").forEach((node) => node.remove());
    template.content.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
    template.content.querySelectorAll("div, p, li, blockquote, h1, h2, h3, pre").forEach((node) => {
        if (node.nextSibling) node.after("\n");
    });
    return template.content.textContent ?? "";
}

export function writeChapterNoteText(content: string) {
    return content.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
}
