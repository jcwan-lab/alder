import { MessagesView } from "../../features/messages/MessagesView";
import { createMemoryRouter, Navigate } from "react-router-dom";
import { AppLayout } from "../AppLayout";
import { WorkbenchView } from "../../features/workbench/WorkbenchView";
import { ConversationView } from "../../features/workbench/ConversationView";
import { RunDetailView } from "../../features/workbench/RunDetailView";
import { HistoryView } from "../../features/history/HistoryView";
import { SettingsView } from "../../features/settings/SettingsView";
import { ProjectsView } from "../../features/workspaces/ProjectsView";
import { paths } from "./paths";
import { WorkflowsView } from "../../features/workflows/WorkflowsView";

export const router = createMemoryRouter(
  [
    {
      element: <AppLayout />,
      children: [
        { path: paths.messages, element: <MessagesView /> },
        { path: paths.home, element: <ProjectsView /> },
        { path: paths.capabilities, element: <Navigate replace to={paths.home} /> },
        { path: paths.newChat, element: <WorkbenchView /> },
        { path: paths.conversation, element: <ConversationView /> },
        { path: paths.run, element: <RunDetailView /> },
        { path: paths.workspaces, element: <ProjectsView /> },
        { path: paths.station, element: <Navigate replace to={paths.workspaces} /> },
        { path: paths.newProject, element: <Navigate replace to={paths.workspaces} /> },
        { path: paths.stationEditor, element: <Navigate replace to={paths.workspaces} /> },
        { path: paths.projectOverview, element: <ProjectsView /> },
        { path: paths.project, element: <ProjectsView /> },
        ...[paths.allWorkflows, paths.workflows, paths.workflowSession].map((path) => ({
          path, element: <WorkflowsView />,
        })),
        { path: paths.projectChat, element: <ProjectsView /> },
        { path: paths.projectEditor, element: <ProjectsView /> },
        { path: paths.projectChats, element: <ProjectsView chatsOnly /> },
        { path: paths.history, element: <HistoryView /> },
        { path: paths.settings, element: <Navigate replace to={paths.models} /> },
        ...[paths.models, paths.connections, paths.preferences, paths.runtime, paths.privacy].map((path) => ({
          path,
          element: <SettingsView />,
        })),
        { path: "*", element: <Navigate replace to={paths.home} /> },
      ],
    },
  ],
  { initialEntries: [paths.home] },
);
