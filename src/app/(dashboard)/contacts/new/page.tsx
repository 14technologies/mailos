"use client";

import { useRouter } from "next/navigation";
import { ContactBookForm } from "@/components/contacts/contact-book-form";
import { useLanguage } from "@/components/language-provider";
import { returnTo } from "@/lib/back-stack";

export default function NewContactPage() {
	const { t } = useLanguage();
	const router = useRouter();
	return (
		<div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-8">
			<h1 className="mb-6 text-2xl font-semibold text-neutral-900">{t("contacts.new")}</h1>
			<ContactBookForm onSaved={() => returnTo("/contacts", (path) => router.push(path), (path) => router.replace(path))} />
		</div>
	);
}
