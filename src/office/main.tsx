import { createRoot } from "react-dom/client";
import "../ui/receipt.css";
import "./office.css";
import { Office } from "./Office";

createRoot(document.getElementById("root")!).render(<Office />);
