import { createRoot } from "react-dom/client";
import Dexie from "dexie";
import "./styles.css";
import "./ui/receipt.css";

/** Some browsers (private mode, embedded previews) block storage. Fall back to memory so practice still works. */
async function storageWorks() {
  try {
    await new Promise<void>((res, rej) => {
      const r = indexedDB.open("__probe");
      r.onsuccess = () => { r.result.close(); res(); };
      r.onerror = () => rej(r.error);
    });
    return true;
  } catch {
    return false;
  }
}

(async () => {
  if (!(await storageWorks())) {
    const f = await import("fake-indexeddb");
    Dexie.dependencies.indexedDB = f.indexedDB;
    Dexie.dependencies.IDBKeyRange = f.IDBKeyRange;
    const { useDB } = await import("./data/db");
    useDB("flowerman-driver");
    (window as unknown as { __memoryOnly: boolean }).__memoryOnly = true;
  }
  const { default: App } = await import("./ui/App");
  createRoot(document.getElementById("root")!).render(<App />);
})();
