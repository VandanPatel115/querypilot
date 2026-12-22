jest.mock("../../../../utils/prisma", () => ({}));
jest.mock("@prisma/client", () => ({}));
const { fillSourceWindow } = require("../../../../utils/helpers/chat");
const { sourceIdentifier } = require("../../../../utils/chats");
const hr = { title: "HR-Policy.docx", published: "1", url: "file://a", text: "HR notice 60 days" };
const vc = { title: "Vendor-Contract.pdf", published: "2", url: "file://b", text: "Vendor 30 days" };
const history = [{ response: JSON.stringify({ sources: [hr, vc] }) }];
test("exclude blocks backfill", () => {
  const { sources } = fillSourceWindow({ nDocs: 4, searchResults: [], history, excludeIdentifiers: [sourceIdentifier(hr)] });
  expect(sources.map((s) => s.title)).toEqual(["Vendor-Contract.pdf"]);
});
test("include limits backfill", () => {
  const { sources } = fillSourceWindow({ nDocs: 4, searchResults: [], history, includeIdentifiers: [sourceIdentifier(vc)] });
  expect(sources.map((s) => s.title)).toEqual(["Vendor-Contract.pdf"]);
});
test("no filters unchanged", () => {
  const { sources } = fillSourceWindow({ nDocs: 4, searchResults: [], history });
  expect(sources.length).toBe(2);
});

const { diversifySources } = require("../../../../utils/helpers/chat");
test("one document cannot take every slot", () => {
  const ranked = [
    ...Array.from({ length: 7 }, (_, i) => ({ title: "Incident.xlsx", text: `row ${i}` })),
    { title: "HR-Policy.docx", text: "60 days" },
    { title: "Vendor-Contract.pdf", text: "30 days" },
  ];
  const kept = diversifySources(ranked, 8, (s) => s.title);
  const titles = kept.map((s) => s.title);
  expect(titles).toContain("Vendor-Contract.pdf");
  expect(titles).toContain("HR-Policy.docx");
  expect(kept.length).toBe(8);
});
test("free slots are refilled best-first", () => {
  const ranked = Array.from({ length: 6 }, (_, i) => ({ title: "Only.docx", text: `${i}` }));
  expect(diversifySources(ranked, 4, (s) => s.title).map((s) => s.text)).toEqual(["0", "1", "2", "3"]);
});

const { annotateSourcesWithAnswer } = require("../../../../utils/helpers/chat");
describe("annotateSourcesWithAnswer", () => {
  const hr = { title: "HR-Policy.docx", text: "<document_metadata>\nsourceDocument: HR-Policy.docx\n</document_metadata>\n\n# 3. Notice Period and Resignation\nThe notice period is 60 days for all confirmed employees. Employees in Grade M3 and above serve a notice period of 90 days.\n- Resignations must be submitted in writing." };
  const vc = { title: "Vendor-Contract.pdf", text: "4. Termination and Notice Period Either party may terminate this agreement for convenience by giving 30 days' written notice to the other party. The Client may terminate immediately if the Vendor commits a material breach." };
  const emp = { title: "Employee-List.xlsx", text: "Employee ID: BP-1001, Name: Ravi Kumar, Department: Human Resources, Leave Balance (days): 14" };
  test("marks only the documents the answer used, with the matching sentence", () => {
    const out = annotateSourcesWithAnswer([hr, vc, emp], "HR Policy: 60 days for confirmed employees (90 days for Grade M3 and above). Vendor Contract: 30 days' written notice.");
    expect(out.find((s) => s.title === "HR-Policy.docx").used).toBe(true);
    const hrOut = out.find((s) => s.title === "HR-Policy.docx");
    expect(hrOut.highlights.join(" ")).toMatch(/60 days for all confirmed/);
    expect(hrOut.highlights.join(" ")).toMatch(/90 days/);
    expect(out.find((s) => s.title === "Vendor-Contract.pdf").highlight).toMatch(/30 days' written notice/);
    expect(out.find((s) => s.title === "Employee-List.xlsx").used).toBe(false);
  });
  test("spreadsheet row is found by its numbers", () => {
    const out = annotateSourcesWithAnswer([hr, emp], "Ravi Kumar's leave balance is 14 days.");
    expect(out.find((s) => s.title === "Employee-List.xlsx").used).toBe(true);
    expect(out.find((s) => s.title === "HR-Policy.docx").used).toBe(false);
  });
  test("falls back to unmarked sources when nothing matches", () => {
    const out = annotateSourcesWithAnswer([hr, vc], "I could not find that.");
    expect(out.every((s) => s.used === undefined)).toBe(true);
  });
});

test("thinking text is ignored when matching", () => {
  const hr = { title: "HR-Policy.docx", text: "The notice period is 60 days for all confirmed employees." };
  const emp = { title: "Employee-List.xlsx", text: "Name: Ravi Kumar, Leave Balance (days): 14" };
  const answer = "<think>The HR policy says the notice period is 60 days for confirmed employees, but the question is about leave.</think>Ravi Kumar's leave balance is 14 days.";
  const out = annotateSourcesWithAnswer([hr, emp], answer);
  expect(out.find((s) => s.title === "HR-Policy.docx").used).toBe(false);
  expect(out.find((s) => s.title === "Employee-List.xlsx").used).toBe(true);
});
