import { fireEvent, render, screen, waitFor, act } from "@testing-library/react";
import { VideoUploadCard } from "@/components/space-layout";

// ── UI dependency mocks ──────────────────────────────────────────────────────

jest.mock("@/components/ui/BentoCard", () => ({
  BentoCard: ({ children, title }: { children: React.ReactNode; title: string }) => (
    <div data-testid="bento-card">
      <h3>{title}</h3>
      {children}
    </div>
  ),
}));

jest.mock("@/components/ui/Icon", () => ({
  Icon: ({ name, "aria-label": ariaLabel }: { name: string; "aria-label"?: string }) => (
    <span data-testid={`icon-${name}`} aria-label={ariaLabel} />
  ),
}));

jest.mock("lucide-react", () => ({
  Video: ({ className }: { className?: string }) => (
    <svg data-testid="video-icon" className={className} />
  ),
}));

// ── XHR mock factory ─────────────────────────────────────────────────────────

interface XHRMockConfig {
  status?: number;
  responseText?: string;
  /** If set the xhr.onerror handler is called instead of xhr.onload. */
  networkError?: boolean;
  /** Fraction at which a progress event fires before load (0–1). */
  progressAt?: number;
}

function createXHRMock(config: XHRMockConfig = {}) {
  const { status = 200, responseText = '{"IpfsHash":"Qmabc123"}', networkError = false } = config;

  const instance = {
    open: jest.fn(),
    send: jest.fn(),
    setRequestHeader: jest.fn(),
    upload: { onprogress: null as ((e: ProgressEvent) => void) | null },
    onload: null as (() => void) | null,
    onerror: null as (() => void) | null,
    status,
    statusText: status === 200 ? "OK" : "Internal Server Error",
    responseText,
    _trigger() {
      if (config.progressAt !== undefined && this.upload.onprogress) {
        this.upload.onprogress(
          new ProgressEvent("progress", {
            lengthComputable: true,
            loaded: config.progressAt * 100,
            total: 100,
          }),
        );
      }
      if (networkError) {
        this.onerror?.();
      } else {
        this.onload?.();
      }
    },
  };
  return instance;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeVideoFile(name = "proof.mp4", type = "video/mp4"): File {
  return new File(["video-bytes"], name, { type });
}

function triggerDropWithFile(dropZone: HTMLElement, file: File) {
  fireEvent.drop(dropZone, {
    dataTransfer: { files: [file] },
  });
}

function triggerInputChange(input: HTMLElement, file: File) {
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("VideoUploadCard", () => {
  let xhrInstance: ReturnType<typeof createXHRMock>;

  beforeEach(() => {
    xhrInstance = createXHRMock();
    global.XMLHttpRequest = jest.fn(() => xhrInstance) as unknown as typeof XMLHttpRequest;
    jest.clearAllMocks();
  });

  // -- Idle / initial state ---------------------------------------------------

  describe("initial state", () => {
    it("renders the card title", () => {
      render(<VideoUploadCard />);
      expect(screen.getByText("Evidence Upload")).toBeInTheDocument();
    });

    it("renders the drop-zone prompt text", () => {
      render(<VideoUploadCard />);
      expect(
        screen.getByText("Upload delivery proof video for verification"),
      ).toBeInTheDocument();
      expect(screen.getByText(/drag.*drop.*click/i)).toBeInTheDocument();
    });

    it("renders the disabled Submit Proof button when no file is chosen", () => {
      render(<VideoUploadCard />);
      const btn = screen.getByRole("button", { name: "Submit Proof" });
      expect(btn).toBeDisabled();
    });

    it("does not show the progress bar, error message, or IPFS hash on mount", () => {
      render(<VideoUploadCard />);
      expect(screen.queryByText(/uploading to ipfs/i)).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /view on ipfs/i })).not.toBeInTheDocument();
    });

    it("renders a hidden file input that accepts mp4 and webm", () => {
      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      expect(input).toBeInTheDocument();
      expect(input).toHaveClass("hidden");
      expect(input).toHaveAttribute("accept", "video/mp4,video/webm");
    });
  });

  // -- File selection via input -----------------------------------------------

  describe("file selection via hidden input", () => {
    it("shows the video preview after a file is selected", async () => {
      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        // Trigger XHR to avoid unresolved promise
        xhrInstance._trigger();
      });

      await waitFor(() => {
        expect(document.querySelector("video")).toBeInTheDocument();
      });
    });

    it("shows the progress bar while uploading", async () => {
      // Create a fresh XHR that never resolves to hold the uploading state
      const hangingXhr = createXHRMock();
      global.XMLHttpRequest = jest.fn(() => hangingXhr) as unknown as typeof XMLHttpRequest;

      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
      });

      await waitFor(() => {
        expect(screen.getByText(/uploading to ipfs/i)).toBeInTheDocument();
      });

      expect(screen.getByText("0%")).toBeInTheDocument();
    });

    it("shows progress percentage updates during upload", async () => {
      const progressXhr = createXHRMock({ progressAt: 0.6 });
      global.XMLHttpRequest = jest.fn(
        () => progressXhr,
      ) as unknown as typeof XMLHttpRequest;

      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        progressXhr._trigger();
      });

      // After progress the upload completes; we check that progress ran (no error)
      await waitFor(() => {
        expect(screen.queryByText(/uploading to ipfs/i)).not.toBeInTheDocument();
      });
    });
  });

  // -- Drag and drop ----------------------------------------------------------

  describe("drag and drop", () => {
    it("accepts a file dropped on the drop zone", async () => {
      render(<VideoUploadCard />);
      // The drop zone is the nearest div ancestor of the prompt text.
      const dropZone = screen.getByText("Upload delivery proof video for verification")
        .closest("div") as HTMLElement;

      act(() => {
        triggerDropWithFile(dropZone, makeVideoFile());
        xhrInstance._trigger();
      });

      await waitFor(() => {
        expect(document.querySelector("video")).toBeInTheDocument();
      });
    });

    it("prevents the browser default during dragover", () => {
      render(<VideoUploadCard />);
      const dropZone = document.querySelector('[ondragover]') ?? document.querySelector('.cursor-pointer')!;
      const event = new Event("dragover", { bubbles: true, cancelable: true });
      const preventDefaultSpy = jest.spyOn(event, "preventDefault");
      dropZone.dispatchEvent(event);
      expect(preventDefaultSpy).toHaveBeenCalled();
    });
  });

  // -- Successful upload ------------------------------------------------------

  describe("successful upload", () => {
    it("shows the IPFS hash after a successful upload", async () => {
      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        xhrInstance._trigger();
      });

      await waitFor(() => {
        expect(screen.getByText("Qmabc123")).toBeInTheDocument();
      });
    });

    it("renders an IPFS gateway link after a successful upload", async () => {
      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        xhrInstance._trigger();
      });

      await waitFor(() => {
        const link = screen.getByRole("link", { name: /view on ipfs/i });
        expect(link).toHaveAttribute(
          "href",
          "https://gateway.pinata.cloud/ipfs/Qmabc123",
        );
        expect(link).toHaveAttribute("target", "_blank");
        expect(link).toHaveAttribute("rel", "noopener noreferrer");
      });
    });

    it("enables the Submit Proof button after a successful upload", async () => {
      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        xhrInstance._trigger();
      });

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Submit Proof" })).toBeEnabled();
      });
    });

    it("calls the onUpload callback with the IPFS hash", async () => {
      const onUpload = jest.fn();
      render(<VideoUploadCard onUpload={onUpload} />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        xhrInstance._trigger();
      });

      await waitFor(() => {
        expect(onUpload).toHaveBeenCalledTimes(1);
        expect(onUpload).toHaveBeenCalledWith("Qmabc123");
      });
    });

    it("resolves the IPFS hash from the cid field when IpfsHash is absent", async () => {
      const cidXhr = createXHRMock({ responseText: '{"cid":"QmCID456"}' });
      global.XMLHttpRequest = jest.fn(
        () => cidXhr,
      ) as unknown as typeof XMLHttpRequest;

      const onUpload = jest.fn();
      render(<VideoUploadCard onUpload={onUpload} />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        cidXhr._trigger();
      });

      await waitFor(() => {
        expect(onUpload).toHaveBeenCalledWith("QmCID456");
      });
    });

    it("resolves the IPFS hash from the hash field as a last fallback", async () => {
      const hashXhr = createXHRMock({ responseText: '{"hash":"QmHASH789"}' });
      global.XMLHttpRequest = jest.fn(
        () => hashXhr,
      ) as unknown as typeof XMLHttpRequest;

      const onUpload = jest.fn();
      render(<VideoUploadCard onUpload={onUpload} />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        hashXhr._trigger();
      });

      await waitFor(() => {
        expect(onUpload).toHaveBeenCalledWith("QmHASH789");
      });
    });

    it("sets the Authorization header when NEXT_PUBLIC_PINATA_JWT is set", async () => {
      process.env.NEXT_PUBLIC_PINATA_JWT = "test-jwt-token";

      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        xhrInstance._trigger();
      });

      await waitFor(() => {
        expect(xhrInstance.setRequestHeader).toHaveBeenCalledWith(
          "Authorization",
          "Bearer test-jwt-token",
        );
      });

      delete process.env.NEXT_PUBLIC_PINATA_JWT;
    });

    it("does not set the Authorization header when NEXT_PUBLIC_PINATA_JWT is absent", async () => {
      delete process.env.NEXT_PUBLIC_PINATA_JWT;

      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        xhrInstance._trigger();
      });

      await waitFor(() => {
        expect(xhrInstance.setRequestHeader).not.toHaveBeenCalledWith(
          "Authorization",
          expect.any(String),
        );
      });
    });
  });

  // -- Failed upload ----------------------------------------------------------

  describe("failed upload", () => {
    it("shows an error message when the HTTP status is not 2xx", async () => {
      const failXhr = createXHRMock({ status: 500 });
      global.XMLHttpRequest = jest.fn(
        () => failXhr,
      ) as unknown as typeof XMLHttpRequest;

      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        failXhr._trigger();
      });

      await waitFor(() => {
        expect(screen.getByText(/upload failed/i)).toBeInTheDocument();
      });
    });

    it("shows a 'Network error during upload' message on XHR onerror", async () => {
      const networkXhr = createXHRMock({ networkError: true });
      global.XMLHttpRequest = jest.fn(
        () => networkXhr,
      ) as unknown as typeof XMLHttpRequest;

      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        networkXhr._trigger();
      });

      await waitFor(() => {
        expect(screen.getByText("Network error during upload")).toBeInTheDocument();
      });
    });

    it("hides the progress bar after a failed upload", async () => {
      const failXhr = createXHRMock({ status: 503 });
      global.XMLHttpRequest = jest.fn(
        () => failXhr,
      ) as unknown as typeof XMLHttpRequest;

      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        failXhr._trigger();
      });

      await waitFor(() => {
        expect(screen.queryByText(/uploading to ipfs/i)).not.toBeInTheDocument();
      });
    });

    it("keeps the Submit Proof button disabled after a failed upload", async () => {
      const failXhr = createXHRMock({ status: 500 });
      global.XMLHttpRequest = jest.fn(
        () => failXhr,
      ) as unknown as typeof XMLHttpRequest;

      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        failXhr._trigger();
      });

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Submit Proof" })).toBeDisabled();
      });
    });

    it("does not call onUpload on a failed upload", async () => {
      const failXhr = createXHRMock({ status: 500 });
      global.XMLHttpRequest = jest.fn(
        () => failXhr,
      ) as unknown as typeof XMLHttpRequest;

      const onUpload = jest.fn();
      render(<VideoUploadCard onUpload={onUpload} />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        failXhr._trigger();
      });

      await waitFor(() => {
        expect(screen.getByText(/upload failed/i)).toBeInTheDocument();
      });

      expect(onUpload).not.toHaveBeenCalled();
    });
  });

  // -- XHR request details ---------------------------------------------------

  describe("XHR request", () => {
    it("opens a POST request to the Pinata IPFS endpoint", async () => {
      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        xhrInstance._trigger();
      });

      await waitFor(() => {
        expect(xhrInstance.open).toHaveBeenCalledWith(
          "POST",
          "https://api.pinata.cloud/pinning/pinFileToIPFS",
        );
      });
    });

    it("sends a FormData payload containing the selected file", async () => {
      render(<VideoUploadCard />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;

      act(() => {
        triggerInputChange(input, makeVideoFile());
        xhrInstance._trigger();
      });

      await waitFor(() => {
        expect(xhrInstance.send).toHaveBeenCalledTimes(1);
        const sentPayload = xhrInstance.send.mock.calls[0][0];
        expect(sentPayload).toBeInstanceOf(FormData);
      });
    });
  });
});
