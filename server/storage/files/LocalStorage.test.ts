import os from "node:os";
import path from "node:path";
import env from "@server/env";
import LocalStorage from "./LocalStorage";

describe("LocalStorage", () => {
  const originalRootDir = env.FILE_STORAGE_LOCAL_ROOT_DIR;

  beforeEach(() => {
    env.FILE_STORAGE_LOCAL_ROOT_DIR = path.join(os.tmpdir(), "outline-storage");
  });

  afterAll(() => {
    env.FILE_STORAGE_LOCAL_ROOT_DIR = originalRootDir;
  });

  it("should keep file paths within the storage root", async () => {
    const storage = new LocalStorage();

    const handle = await storage.getFileHandle("uploads/test/file.txt");

    expect(handle.path.startsWith(env.FILE_STORAGE_LOCAL_ROOT_DIR!)).toBe(true);
  });

  it("should reject sibling prefix traversal outside the storage root", async () => {
    const storage = new LocalStorage();

    await expect(
      storage.getFileHandle("../outline-storage-evil/file.txt")
    ).rejects.toThrow("Invalid file path");
  });
});
