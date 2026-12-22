import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GuidePage } from "../../../components/GuidePage";
import {
  buildGuideMetadata,
  DYNAMIC_GUIDES,
  getDynamicGuide,
} from "../../../lib/guides";

export const dynamicParams = false;

export function generateStaticParams() {
  return DYNAMIC_GUIDES.map((guide) => ({ slug: guide.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const guide = getDynamicGuide(slug);
  if (!guide) return {};
  return buildGuideMetadata(guide);
}

export default async function DynamicGuideRoute({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const guide = getDynamicGuide(slug);
  if (!guide) notFound();
  return <GuidePage guide={guide} />;
}
