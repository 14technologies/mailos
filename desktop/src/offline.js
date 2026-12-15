"use strict";
const target = new URLSearchParams(location.search).get("retry");
const retry = () => { if (target && /^https?:/.test(target)) location.href = target; };
document.getElementById("retry").addEventListener("click", retry);
window.addEventListener("online", retry);
setInterval(() => { if (navigator.onLine) retry(); }, 30000);
