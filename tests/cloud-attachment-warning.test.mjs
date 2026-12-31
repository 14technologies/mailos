import assert from "node:assert/strict";
import test from "node:test";
import { CLOUD_ATTACHMENT_THRESHOLD_BYTES, GENERAL_MESSAGE_LIMIT_BYTES, MIME_SAFETY_MARGIN_BYTES, getCloudAttachmentWarning, planCloudAttachmentDelivery } from "../src/lib/email/cloud-attachment-budget.ts";
import { base64FromBuffer } from "../src/lib/email/base64.ts";

const message = { subject: "PDF attachment", html: "<p>Hello</p>", text: "Hello", headers: {} };

test("ordinary 1.2 MB attachments have no banner for Cloudflare, Resend, SES or unknown selection", () => {
	for (const provider of ["cloudflare", "resend", "ses", "none", undefined]) {
		assert.equal(getCloudAttachmentWarning(provider, [1_200_000], message), null);
	}
	assert.deepEqual(planCloudAttachmentDelivery([1_200_000], message).direct, [true]);
});

test("individual Cloudflare fallback threshold is precise: exactly 3 MB can stay direct, 3 MB + 1 byte links", () => {
	assert.equal(getCloudAttachmentWarning("cloudflare", [CLOUD_ATTACHMENT_THRESHOLD_BYTES], message), null);
	assert.equal(getCloudAttachmentWarning("cloudflare", [CLOUD_ATTACHMENT_THRESHOLD_BYTES + 1], message), "will");
	assert.equal(getCloudAttachmentWarning(undefined, [CLOUD_ATTACHMENT_THRESHOLD_BYTES + 1], message), "may");
	assert.equal(getCloudAttachmentWarning("resend", [CLOUD_ATTACHMENT_THRESHOLD_BYTES + 1], message), null);
	assert.equal(getCloudAttachmentWarning("ses", [CLOUD_ATTACHMENT_THRESHOLD_BYTES + 1], message), null);
});

test("multiple small files and message bodies are counted against encoded MIME budget", () => {
	assert.deepEqual(planCloudAttachmentDelivery([2_000_000, 2_000_000], message).direct, [true, false]);
	assert.equal(getCloudAttachmentWarning("cloudflare", [2_000_000, 2_000_000], message), "may");
	assert.equal(getCloudAttachmentWarning("cloudflare", [1_200_000, 1_200_000], message), null);
	assert.equal(getCloudAttachmentWarning("cloudflare", [1_200_000], { ...message, html: "x".repeat(3_500_000) }), "may");
	const base = planCloudAttachmentDelivery([], message).estimatedSize;
	const remaining = GENERAL_MESSAGE_LIMIT_BYTES - MIME_SAFETY_MARGIN_BYTES - base - (Math.ceil(2_000_000 / 3) * 4 + 2048);
	const room = Math.floor((remaining - 2048) / 4) * 3;
	assert.deepEqual(planCloudAttachmentDelivery([2_000_000, room], message).direct, [true, true]);
	assert.deepEqual(planCloudAttachmentDelivery([2_000_000, room + 3], message).direct, [true, false]);
	assert.equal(getCloudAttachmentWarning("cloudflare", [], message), null);
});

test("native Base64 attachment encoding preserves exact bytes including odd boundaries", () => {
	for (const size of [0, 1, 2, 3, 32767, 32768, 32769, 1_200_000, 3_000_001]) {
		const bytes = Uint8Array.from({ length: size }, (_, i) => i & 255);
		assert.deepEqual(Buffer.from(base64FromBuffer(bytes.buffer), "base64"), Buffer.from(bytes));
	}
});
