"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "@/components/icons";
import { ContactBookForm } from "@/components/contacts/contact-book-form";
import { useLanguage } from "@/components/language-provider";

export default function NewContactPage() {
	const { t } = useLanguage();
	const router = useRouter();
	return (
		<div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-8">
			<Link href="/contacts" className="mb-4 inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-neutral-900"><ArrowLeft className="h-4 w-4" />{t("navigation.contacts")}</Link>
			<h1 className="mb-6 text-2xl font-semibold text-neutral-900">{t("contacts.new")}</h1>
			<ContactBookForm onSaved={() => router.push("/contacts")} />
		</div>
	);
}
