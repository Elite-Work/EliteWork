import { render, screen } from "@testing-library/react";
import Divider from "@/components/Divider";

// Divider is purely presentational: it has no loading or error state, so the
// states covered are with/without a label in each orientation.
describe("Divider", () => {
  describe("horizontal (default)", () => {
    it("renders a full-width line without a label", () => {
      const { container } = render(<Divider />);

      const root = container.firstElementChild;
      expect(root).toHaveClass("w-full");
      expect(root).not.toHaveClass("h-full");
      expect(root?.querySelector("div")).toHaveClass("h-px", "bg-border-default");
      expect(container.querySelector("span")).not.toBeInTheDocument();
    });

    it("renders the label alongside the line", () => {
      const { container } = render(<Divider label="OR" />);

      expect(screen.getByText("OR")).toHaveClass("left-1/2", "whitespace-nowrap");
      expect(container.querySelector(".h-px")).toBeInTheDocument();
    });
  });

  describe("vertical", () => {
    it("renders a full-height line without a label", () => {
      const { container } = render(<Divider orientation="vertical" />);

      const root = container.firstElementChild;
      expect(root).toHaveClass("w-px", "h-full", "bg-border-default");
      expect(root).not.toHaveClass("w-full");
      expect(root).toBeEmptyDOMElement();
    });

    it("renders the label", () => {
      render(<Divider orientation="vertical" label="OR" />);

      expect(screen.getByText("OR")).toBeInTheDocument();
    });
  });

  it.each(["horizontal", "vertical"] as const)(
    "treats an empty label as no label when %s",
    (orientation) => {
      const { container } = render(<Divider orientation={orientation} label="" />);

      expect(container.querySelector("span")).not.toBeInTheDocument();
    },
  );

  it.each(["horizontal", "vertical"] as const)(
    "adds className to the base classes when %s",
    (orientation) => {
      const { container } = render(
        <Divider orientation={orientation} className="my-4" />,
      );

      expect(container.firstElementChild).toHaveClass("relative", "flex", "my-4");
    },
  );
});
