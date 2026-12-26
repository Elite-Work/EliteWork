import { render } from "@testing-library/react";
import RegisterSW from "@/components/RegisterSW";
import { registerServiceWorker } from "@/lib/register-sw";

jest.mock("@/lib/register-sw", () => ({
  registerServiceWorker: jest.fn(),
}));

describe("RegisterSW", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("registers the service worker once on mount", () => {
    render(<RegisterSW />);

    expect(registerServiceWorker).toHaveBeenCalledTimes(1);
    expect(registerServiceWorker).toHaveBeenCalledWith();
  });

  it("does not register again on re-render", () => {
    const { rerender } = render(<RegisterSW />);

    rerender(<RegisterSW />);

    expect(registerServiceWorker).toHaveBeenCalledTimes(1);
  });

  it("registers again when the component remounts", () => {
    const { unmount } = render(<RegisterSW />);
    unmount();

    render(<RegisterSW />);

    expect(registerServiceWorker).toHaveBeenCalledTimes(2);
  });

  it("renders nothing to the DOM", () => {
    const { container } = render(<RegisterSW />);

    expect(container).toBeEmptyDOMElement();
  });
});
