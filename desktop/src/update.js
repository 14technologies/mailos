"use strict";
const $ = (id) => document.getElementById(id);
function render(state) {
	if (state.version) $("title").textContent = `Update to MailOS ${state.version}`;
	if (state.notes) { $("notes").hidden = false; $("notes").textContent = state.notes; }
	const auto = state.canSelfUpdate;
	$("steps").hidden = auto;
	$("download").hidden = !auto || state.status !== "error";
	$("go").textContent = auto ? "Update now" : "Download the update";
	$("bar").hidden = !(state.status === "downloading" || state.status === "ready");
	$("fill").style.width = `${state.progress || 0}%`;
	$("go").disabled = auto && (state.status === "downloading" || state.status === "ready");
	const status = $("status");
	status.classList.toggle("error", state.status === "error");
	status.textContent = state.status === "downloading" ? `Downloading… ${state.progress || 0}%`
		: state.status === "ready" ? "Installing. MailOS reopens by itself in a moment."
		: state.status === "error" ? `The update could not be downloaded: ${state.error || "unknown error"}`
		: `You have version ${state.current}.`;
}
window.mailosUpdate.onState(render);
window.mailosUpdate.state().then(render);
$("go").addEventListener("click", async () => {
	const state = await window.mailosUpdate.state();
	if (state.canSelfUpdate) window.mailosUpdate.start();
	else window.mailosUpdate.openDownload();
});
$("download").addEventListener("click", () => window.mailosUpdate.openDownload());
