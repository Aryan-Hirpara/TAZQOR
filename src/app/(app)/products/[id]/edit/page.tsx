import { Suspense } from "react";
import { ProductForm } from "@/components/products/ProductForm";

export default async function EditProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <Suspense
      fallback={
        <div className="p-10 text-center text-xs text-neutral-500">
          Loading product editor...
        </div>
      }
    >
      <ProductForm productId={id} />
    </Suspense>
  );
}
