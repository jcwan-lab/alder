import { RouterProvider } from "react-router-dom";
import { ErrorBoundary } from "./ErrorBoundary";
import { Workspace } from "./Workspace";
import { router } from "./navigation/router";

export function App() {
  return (
    <ErrorBoundary>
      <Workspace>
        <RouterProvider router={router} />
      </Workspace>
    </ErrorBoundary>
  );
}
