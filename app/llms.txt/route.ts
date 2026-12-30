import { domainData, meta, productGroupData } from "@/lib/data/loaders";

export const dynamic = "force-static";

export function GET() {
	const { profile } = meta;
	const domains = domainData.en;
	const topSkills = domains
		.flatMap((d) => d.skills)
		.sort((a, b) => b.project_count - a.project_count)
		.slice(0, 10);

	return new Response(`# Jason Chen — ${profile.title}

${profile.summary}

## Contact

- Email: ${profile.email}
- LinkedIn: https://www.linkedin.com/in/jason-cj-chen
- GitHub: https://github.com/jasonChen0604

## Site Sections

- / — Hero and featured projects overview
- /skills — ${domains.length} skill domains with proficiency levels (expert/proficient/familiar)
- /product — ${productGroupData.en.length} product groups covering ${profile.total_projects} projects
- /blog — Article series on k3s, GitLab and building with Claude Code
- /experience — Work experience, education and certifications
- /about — How this site was built (data pipeline and tech stack)

## Top Skills (by project count)

${topSkills.map((s, i) => `${i + 1}. ${s.tag} (${s.project_count} projects) — ${s.level}`).join("\n")}

## Key Domains

${domains
	.map(
		(d) =>
			`- ${d.label}: ${d.skills
				.slice(0, 6)
				.map((s) => s.tag)
				.join(", ")} (${d.project_count} projects)`,
	)
	.join("\n")}
`);
}
