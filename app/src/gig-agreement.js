// PLACEHOLDER. A lawyer must replace this text, and change the version, before real people sign it.
export const GIG_VERSION = 'draft-0';

export const gigAgreement = (gig) => `DRAFT, NOT YET REVIEWED BY A LAWYER

Writing agreement, arranged through Open Story Market by Orcupie Studios

Work: ${gig.format}, ${gig.genre}, in ${gig.language}
Price: $${gig.budget_cents / 100}, including the $${gig.fee_cents / 100} commitment fee already paid
Deadline: ${new Date(gig.deadline * 1000).toISOString().slice(0, 10)}

1. The idea belongs to the client. The writer keeps it confidential and will not reuse it.
2. Who owns the finished writing, how the writer is credited, how many revisions are included, what happens if a deadline is missed and how disputes are settled: TO BE DRAFTED BY A LAWYER.
3. The client pays for each stage before work on it starts: outline (30%), first draft (30%), final (40%). The writer is paid after the client approves the stage. Orcupie Studios keeps 15% of the price.
4. Neither side takes this work or its payment off the platform.`;
