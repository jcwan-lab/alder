import { RouterProvider } from "react-router-dom";
import { Workspace } from "./Workspace";
import { router } from "./navigation/router";

export function App() {
  return (
    <Workspace>
      <RouterProvider router={router} />
    </Workspace>
  );
}
