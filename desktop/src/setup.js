"use strict";
const params = new URLSearchParams(location.search);
const input = document.getElementById("server");
const error = document.getElementById("error");
const button = document.getElementById("go");
input.value = (params.get("server") || "").replace(/^https:\/\//, "");
error.textContent = params.get("message") || "";
input.select();
document.getElementById("form").addEventListener("submit", async (event) => {
	event.preventDefault();
	button.disabled = true;
	button.textContent = "Connecting…";
	error.textContent = "";
	const result = await window.mailos.connect(input.value);
	if (!result.ok) {
		error.textContent = result.error;
		button.disabled = false;
		button.textContent = "Continue";
	}
});
