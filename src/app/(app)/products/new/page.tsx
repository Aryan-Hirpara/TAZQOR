"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ProductForm } from "@/components/products/ProductForm";

function NewProductInner() {
  const searchParams = useSearchParams();
  const editId = searchParams.get("edit") || undefined;
  return <ProductForm productId={editId} />;
}

export default function NewProductPage() {
  return (
    <Suspense
      fallback={<div className="p-10 text-center text-xs text-neutral-500">Loading product form...</div>}
    >
      <NewProductInner />
    </Suspense>
  );
}
