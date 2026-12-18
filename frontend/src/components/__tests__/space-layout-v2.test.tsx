import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VideoUploadCard } from "@/components/space-layout-v2";

/**
 * Minimal XMLHttpRequest stand-in so tests can drive upload progress and
 * completion by hand instead of hitting the Pinata API.
 */
class FakeXHR {
  static instances: FakeXHR[] = [];

  status = 0;
  statusText = "";
  responseText = "";
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  open = jest.fn();
  setRequestHeader = jest.fn();
  send = jest.fn();

  constructor() {
    FakeXHR.instances.push(this);
  }
}

const OriginalXHR = window.XMLHttpRequest;

function latestXhr(): FakeXHR {
  const xhr = FakeXHR.instances[FakeXHR.instances.length - 1];
  if (!xhr) throw new Error("No XHR was created");
  return xhr;
}

function selectFile(container: HTMLElement, file: File) {
  const input = container.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

function makeVideo(name = "proof.mp4") {
  return new File(["video-bytes"], name, { type: "video/mp4" });
}

describe("VideoUploadCard", () => {
  beforeEach(() => {
    FakeXHR.instances = [];
    window.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;
    // jsdom does not implement object URLs.
    URL.createObjectURL = jest.fn(() => "blob:preview");
  });

  afterEach(() => {
    window.XMLHttpRequest = OriginalXHR;
    jest.restoreAllMocks();
  });

  it("renders the idle empty state with a disabled submit button", () => {
    render(<VideoUploadCard />);

    expect(screen.getByText("Evidence Upload")).toBeInTheDocument();
    expect(
      screen.getByText("Upload delivery proof video for verification"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Drag & drop or click to browse"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Uploading to IPFS…")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit Proof" })).toBeDisabled();
  });

  it("shows upload progress while the file is uploading", () => {
    const { container } = render(<VideoUploadCard />);

    selectFile(container, makeVideo());

    expect(screen.getByText("Uploading to IPFS…")).toBeInTheDocument();
    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit Proof" })).toBeDisabled();

    act(() => {
      latestXhr().upload.onprogress?.({
        lengthComputable: true,
        loaded: 40,
        total: 100,
      } as ProgressEvent);
    });

    expect(screen.getByText("40%")).toBeInTheDocument();
    // The preview replaces the placeholder once a file is selected.
    expect(document.querySelector("video")).toHaveAttribute(
      "src",
      "blob:preview",
    );
  });

  it("populated state: shows the IPFS hash, gateway link and enables submit", async () => {
    const onUpload = jest.fn();
    const { container } = render(<VideoUploadCard onUpload={onUpload} />);

    selectFile(container, makeVideo());

    const xhr = latestXhr();
    act(() => {
      xhr.status = 200;
      xhr.statusText = "OK";
      xhr.responseText = JSON.stringify({ IpfsHash: "QmTestHash123" });
      xhr.onload?.();
    });

    await waitFor(() =>
      expect(screen.getByText("QmTestHash123")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Uploading to IPFS…")).not.toBeInTheDocument();
    expect(onUpload).toHaveBeenCalledWith("QmTestHash123");

    const link = screen.getByRole("link", { name: "View on IPFS" });
    expect(link).toHaveAttribute(
      "href",
      "https://gateway.pinata.cloud/ipfs/QmTestHash123",
    );
    expect(link).toHaveAttribute("target", "_blank");

    expect(screen.getByRole("button", { name: "Submit Proof" })).toBeEnabled();
  });

  it("falls back to the cid field when IpfsHash is absent", async () => {
    const { container } = render(<VideoUploadCard />);

    selectFile(container, makeVideo());

    const xhr = latestXhr();
    act(() => {
      xhr.status = 200;
      xhr.responseText = JSON.stringify({ cid: "bafyCid456" });
      xhr.onload?.();
    });

    await waitFor(() =>
      expect(screen.getByText("bafyCid456")).toBeInTheDocument(),
    );
  });

  it("error state: shows the server error and keeps submit disabled", async () => {
    const onUpload = jest.fn();
    const { container } = render(<VideoUploadCard onUpload={onUpload} />);

    selectFile(container, makeVideo());

    const xhr = latestXhr();
    act(() => {
      xhr.status = 500;
      xhr.statusText = "Internal Server Error";
      xhr.onload?.();
    });

    expect(
      await screen.findByText("Upload failed: Internal Server Error"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(onUpload).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Submit Proof" })).toBeDisabled();
  });

  it("error state: shows a message on network failure", async () => {
    const { container } = render(<VideoUploadCard />);

    selectFile(container, makeVideo());

    act(() => {
      latestXhr().onerror?.();
    });

    expect(
      await screen.findByText("Network error during upload"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Uploading to IPFS…")).not.toBeInTheDocument();
  });
});
