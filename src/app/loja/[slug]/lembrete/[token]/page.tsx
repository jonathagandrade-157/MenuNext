import type { Metadata } from "next";
import { CartReminderOptOut } from "@/components/loja/CartReminderOptOut";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: PageProps<"/loja/[slug]/lembrete/[token]">) {
  const { slug, token } = await params;
  return <CartReminderOptOut slug={slug} token={token} />;
}
