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
