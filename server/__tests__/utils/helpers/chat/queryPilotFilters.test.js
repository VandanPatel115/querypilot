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
