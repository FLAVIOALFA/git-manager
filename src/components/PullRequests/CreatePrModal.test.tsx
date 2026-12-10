import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../api/git", () => ({
  getPrContext: vi.fn(),
  createPullRequest: vi.fn(),
  listPullRequests: vi.fn(async () => []),
  describeError: vi.fn(String),
}));

import * as api from "../../api/git";
import { useRepoStore } from "../../store/useRepoStore";
import CreatePrModal from "./CreatePrModal";

describe("CreatePrModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRepoStore.getState().reset();
    vi.mocked(api.getPrContext).mockResolvedValue({
      remotes: [
        {
          remote_name: "origin",
          provider: "github",
          full_name: "lainco/mbv.cms.front",
          url: "git@github.com:lainco/mbv.cms.front.git",
        },
      ],
      detected_provider: "github",
      templates: [
        {
          name: "pull_request_template.md",
          path: ".github/pull_request_template.md",
          content: "## Describe your changes\n",
        },
      ],
      gh_available: true,
      gh_authenticated: true,
      gh_user: "flavio",
      configured_tokens: { github: false, gitlab: false, bitbucket: false },
    });
    vi.mocked(api.createPullRequest).mockResolvedValue({
      number: 42,
      url: "https://github.com/lainco/mbv.cms.front/pull/42",
      title: "Add feature",
    });

    useRepoStore.setState({
      repo: { path: "/r", name: "mbv.cms.front", head: { branch: "feature/add-feature", sha: "1" } },
      refs: [
        { name: "feature/add-feature", kind: "local", sha: "1", is_head: true },
        { name: "main", kind: "local", sha: "2", is_head: false },
      ],
      prModal: { open: true, fromBranch: "feature/add-feature", toBranch: "main" },
    });
  });

  it("auto-loads PR template, pre-fills branches, and submits PR", async () => {
    render(<CreatePrModal />);
    expect(await screen.findByText(/Connected via gh CLI \(flavio\)/)).toBeInTheDocument();
    expect(screen.getByLabelText("Description")).toHaveValue("## Describe your changes\n");

    const titleInput = screen.getByLabelText("Title");
    await userEvent.clear(titleInput);
    await userEvent.type(titleInput, "Add feature");
    await userEvent.click(screen.getByLabelText("Submit as draft"));
    await userEvent.click(screen.getByRole("button", { name: "Create Pull Request" }));

    await waitFor(() =>
      expect(api.createPullRequest).toHaveBeenCalledWith({
        provider: "github",
        from_repo: "lainco/mbv.cms.front",
        from_branch: "feature/add-feature",
        to_repo: "lainco/mbv.cms.front",
        to_branch: "main",
        title: "Add feature",
        description: "## Describe your changes\n",
        draft: true,
      }),
    );

    const toast = useRepoStore.getState().toasts[0];
    expect(toast).toMatchObject({
      message: "Created Pull Request #42: Add feature",
      kind: "ok",
      description: "feature/add-feature → main",
      linkUrl: "https://github.com/lainco/mbv.cms.front/pull/42",
      durationMs: 8000,
      action: {
        label: "Open PR ↗",
        href: "https://github.com/lainco/mbv.cms.front/pull/42",
      },
    });
  });

  it("allows searching and selecting branches in From/To Branch selectors", async () => {
    useRepoStore.setState({
      refs: [
        { name: "feature/add-feature", kind: "local", sha: "1", is_head: true },
        { name: "main", kind: "local", sha: "2", is_head: false },
        { name: "pack/alw-397-iteration-9", kind: "remote", sha: "3", is_head: false },
        { name: "pack/alw-175-iteration-4", kind: "remote", sha: "4", is_head: false },
      ],
    });
    render(<CreatePrModal />);

    await userEvent.click(screen.getByRole("button", { name: "To Branch" }));
    const search = screen.getByLabelText("Search To Branch");
    await userEvent.type(search, "397");

    expect(screen.getByRole("button", { name: "pack/alw-397-iteration-9" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "pack/alw-175-iteration-4" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "pack/alw-397-iteration-9" }));
    expect(screen.getByRole("button", { name: "To Branch" })).toHaveTextContent(
      "pack/alw-397-iteration-9",
    );
  });
});
