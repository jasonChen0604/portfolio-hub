import type { Metadata } from "next";
import { SkillsClient } from "@/components/skills/SkillsClient";
import { domainData } from "@/lib/data/loaders";

export const metadata: Metadata = {
	title: "Skills",
	description:
		"Technical domains spanning Frontend, Backend, AI/LLM, DevOps, Mobile, and more — including RAG and on-prem LLM work — across 150+ projects.",
};

export default function SkillsPage() {
	return <SkillsClient domainsEn={domainData.en} domainsZh={domainData.zh} />;
}
