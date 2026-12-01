-- ============================================================
-- TAZQOR Business Manager — Customer Pricing Categories
-- Migration: 20240018_customer_categories.sql
-- ============================================================
-- Adds explicit 'wholesaler', 'retailer', and 'reseller' values
-- to the customer_type enum so customer profiles cleanly align
-- with Wholesaler (WP), Retailer (WOP), and Reseller (WOP).
-- ============================================================

ALTER TYPE public.customer_type ADD VALUE IF NOT EXISTS 'wholesaler';
ALTER TYPE public.customer_type ADD VALUE IF NOT EXISTS 'retailer';
ALTER TYPE public.customer_type ADD VALUE IF NOT EXISTS 'reseller';
