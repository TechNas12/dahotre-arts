"use client";

import { useEffect, useState, useMemo, useTransition } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { 
  Printer, CheckCircle2, AlertCircle, Building2, CreditCard, 
  Shield, Settings2, Save, Tags, Plus, Edit2, Trash2, 
  Sparkles, Layers, Search, RefreshCw, X, ShieldAlert,
  SlidersHorizontal, Check, Zap, Info
} from "lucide-react";
import { updatePasswordAction } from "@/app/actions/auth";
import { 
  CategoryManagementData, 
  CategoryWithCount,
  createCategoryAction,
  updateCategoryAction,
  deleteCategoryAction,
  toggleCategoryIsolationAction
} from "@/app/actions/categories";

type Tab = "general" | "printer" | "categories" | "security";

export default function SettingsView({
  userRole,
  initialCategoryData,
}: {
  userRole: string;
  initialCategoryData: CategoryManagementData | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialTabParam = searchParams.get("tab") as Tab | null;
  const isSuperAdmin = userRole === "SUPERADMIN";

  const [activeTab, setActiveTab] = useState<Tab>(() => {
    if (initialTabParam === "categories" && isSuperAdmin) return "categories";
    if (initialTabParam && ["general", "printer", "security"].includes(initialTabParam)) {
      return initialTabParam;
    }
    return "general";
  });

  const [isPending, startTransition] = useTransition();
  const [saveMessage, setSaveMessage] = useState("");
  const [saveStatus, setSaveStatus] = useState<"success" | "error" | null>(null);

  const showNotification = (msg: string, status: "success" | "error") => {
    setSaveStatus(status);
    setSaveMessage(msg);
    setTimeout(() => {
      setSaveMessage("");
      setSaveStatus(null);
    }, 4000);
  };

  // General Settings State
  const [businessName, setBusinessName] = useState("");
  const [businessAddress, setBusinessAddress] = useState("");
  const [businessPhone, setBusinessPhone] = useState("");
  const [gstin, setGstin] = useState("");
  const [upiId, setUpiId] = useState("");

  // Printer & POS Settings State
  const [pageSize, setPageSize] = useState<"a4" | "a5">("a5");
  const [autoPrint, setAutoPrint] = useState(false);
  
  // Security State
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // USB Printer State
  const [printerConnected, setPrinterConnected] = useState<boolean>(false);
  const [printerName, setPrinterName] = useState<string | null>(null);
  const [usbSupported, setUsbSupported] = useState<boolean>(true);
  const [isSecure, setIsSecure] = useState<boolean>(true);

  // Categories & Isolation State
  const [categoryData, setCategoryData] = useState<CategoryManagementData | null>(initialCategoryData);
  const [categorySearch, setCategorySearch] = useState("");
  
  // Modals State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [isAddingCategory, setIsAddingCategory] = useState(false);

  const [editingCategory, setEditingCategory] = useState<CategoryWithCount | null>(null);
  const [editCategoryName, setEditCategoryName] = useState("");
  const [isUpdatingCategory, setIsUpdatingCategory] = useState(false);

  const [deletingCategory, setDeletingCategory] = useState<CategoryWithCount | null>(null);
  const [isDeletingCategory, setIsDeletingCategory] = useState(false);

  const [confirmIsolationModal, setConfirmIsolationModal] = useState<{
    open: boolean;
    targetCategoryId: number | null;
    targetCategoryName: string | null;
  }>({
    open: false,
    targetCategoryId: null,
    targetCategoryName: null,
  });
  const [isUpdatingIsolation, setIsUpdatingIsolation] = useState(false);

  // Selected isolation dropdown state
  const [selectedIsolateDropdown, setSelectedIsolateDropdown] = useState<string>(
    initialCategoryData?.isolatedCategoryId ? String(initialCategoryData.isolatedCategoryId) : "NONE"
  );

  useEffect(() => {
    if (categoryData?.isolatedCategoryId) {
      setSelectedIsolateDropdown(String(categoryData.isolatedCategoryId));
    } else {
      setSelectedIsolateDropdown("NONE");
    }
  }, [categoryData?.isolatedCategoryId]);

  useEffect(() => {
    // Load saved settings
    setBusinessName(localStorage.getItem("settings_businessName") || "Dahotre Arts");
    setBusinessAddress(localStorage.getItem("settings_businessAddress") || "Mumbai, Maharashtra");
    setBusinessPhone(localStorage.getItem("settings_businessPhone") || "");
    setGstin(localStorage.getItem("settings_gstin") || "");
    setUpiId(localStorage.getItem("settings_upiId") || "");
    setAutoPrint(localStorage.getItem("settings_autoPrint") === "true");

    const savedSize = localStorage.getItem("printerPageSize");
    if (savedSize === "a4" || savedSize === "a5") {
      setPageSize(savedSize);
    } else {
      setPageSize("a5");
      localStorage.setItem("printerPageSize", "a5");
    }

    // Check for WebUSB support
    const nav: any = typeof navigator !== "undefined" ? navigator : undefined;
    const secure = typeof window !== "undefined" ? window.isSecureContext : false;
    setIsSecure(secure);
    
    if (!secure) {
      setUsbSupported(false);
    } else if (nav && nav.usb) {
      checkPrinters();
      
      const handleConnect = (event: any) => {
        if (isPrinterDevice(event.device)) {
          setPrinterConnected(true);
          setPrinterName(event.device.productName || "Unknown Printer");
        }
      };
      
      const handleDisconnect = (event: any) => {
        if (isPrinterDevice(event.device)) {
          checkPrinters();
        }
      };

      nav.usb.addEventListener("connect", handleConnect);
      nav.usb.addEventListener("disconnect", handleDisconnect);
      
      return () => {
        nav.usb.removeEventListener("connect", handleConnect);
        nav.usb.removeEventListener("disconnect", handleDisconnect);
      };
    } else {
      setUsbSupported(false);
    }
  }, []);

  const isPrinterDevice = (device: any) => {
    return device.configuration?.interfaces.some(
      (iface: any) => iface.alternates.some((alt: any) => alt.interfaceClass === 7)
    ) || device.deviceClass === 7;
  };

  const checkPrinters = async () => {
    try {
      const nav: any = navigator;
      const devices = await nav.usb.getDevices();
      const printer = devices.find((d: any) => isPrinterDevice(d) || d.productName?.toLowerCase().includes("print"));
      if (printer) {
        setPrinterConnected(true);
        setPrinterName(printer.productName || "Unknown Printer");
      } else {
        setPrinterConnected(false);
        setPrinterName(null);
      }
    } catch (error) {
      console.error("Error checking USB devices", error);
    }
  };

  const requestPrinter = async () => {
    try {
      const nav: any = navigator;
      if (!nav.usb) return;
      const device = await nav.usb.requestDevice({
        filters: []
      });
      if (device) {
        setPrinterConnected(true);
        setPrinterName(device.productName || "Unknown Printer");
      }
    } catch (error) {
      console.error("User cancelled or no device selected", error);
    }
  };

  const handleSaveGeneral = () => {
    localStorage.setItem("settings_businessName", businessName);
    localStorage.setItem("settings_businessAddress", businessAddress);
    localStorage.setItem("settings_businessPhone", businessPhone);
    localStorage.setItem("settings_gstin", gstin);
    localStorage.setItem("settings_upiId", upiId);
    showNotification("General settings saved successfully.", "success");
  };

  const handleSavePrinter = () => {
    localStorage.setItem("printerPageSize", pageSize);
    localStorage.setItem("settings_autoPrint", autoPrint.toString());
    showNotification("Printer & POS settings saved successfully.", "success");
  };

  const handleSaveSecurity = async () => {
    if (newPassword !== confirmPassword) {
      showNotification("Passwords do not match!", "error");
      return;
    }
    
    try {
      const res = await updatePasswordAction(currentPassword, newPassword);
      if (res.error) {
        showNotification(`Error: ${res.error}`, "error");
      } else {
        showNotification("Security settings updated successfully.", "success");
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
      }
    } catch (err: any) {
      showNotification(`Error: ${err.message || "An unexpected error occurred"}`, "error");
    }
  };

  // --- Category Actions ---

  const filteredCategories = useMemo(() => {
    if (!categoryData?.categories) return [];
    if (!categorySearch.trim()) return categoryData.categories;
    const q = categorySearch.toLowerCase().trim();
    return categoryData.categories.filter((c) =>
      c.name.toLowerCase().includes(q)
    );
  }, [categoryData?.categories, categorySearch]);

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;

    setIsAddingCategory(true);
    try {
      const res = await createCategoryAction(newCategoryName);
      if (res.error) {
        showNotification(res.error, "error");
      } else {
        showNotification(`Category "${newCategoryName.trim()}" created successfully.`, "success");
        setIsAddModalOpen(false);
        setNewCategoryName("");
        // Refresh local category list
        if (categoryData && res.category) {
          const newCat: CategoryWithCount = {
            id: res.category.id,
            name: res.category.name,
            productCount: 0,
            isIsolated: false,
          };
          setCategoryData({
            ...categoryData,
            categories: [...categoryData.categories, newCat].sort((a, b) => a.name.localeCompare(b.name)),
            totalCategories: categoryData.totalCategories + 1,
          });
        }
        router.refresh();
      }
    } catch (err: any) {
      showNotification(err.message || "Failed to create category", "error");
    } finally {
      setIsAddingCategory(false);
    }
  };

  const handleUpdateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCategory || !editCategoryName.trim()) return;

    setIsUpdatingCategory(true);
    try {
      const res = await updateCategoryAction(editingCategory.id, editCategoryName);
      if (res.error) {
        showNotification(res.error, "error");
      } else {
        showNotification(`Category updated to "${editCategoryName.trim()}".`, "success");
        if (categoryData) {
          const updated = categoryData.categories.map((c) =>
            c.id === editingCategory.id ? { ...c, name: editCategoryName.trim() } : c
          );
          setCategoryData({
            ...categoryData,
            categories: updated.sort((a, b) => a.name.localeCompare(b.name)),
            isolatedCategoryName:
              categoryData.isolatedCategoryId === editingCategory.id
                ? editCategoryName.trim()
                : categoryData.isolatedCategoryName,
          });
        }
        setEditingCategory(null);
        router.refresh();
      }
    } catch (err: any) {
      showNotification(err.message || "Failed to update category", "error");
    } finally {
      setIsUpdatingCategory(false);
    }
  };

  const handleDeleteCategory = async () => {
    if (!deletingCategory) return;

    setIsDeletingCategory(true);
    try {
      const res = await deleteCategoryAction(deletingCategory.id);
      if (res.error) {
        showNotification(res.error, "error");
      } else {
        showNotification(`Category "${deletingCategory.name}" deleted.`, "success");
        if (categoryData) {
          setCategoryData({
            ...categoryData,
            categories: categoryData.categories.filter((c) => c.id !== deletingCategory.id),
            totalCategories: categoryData.totalCategories - 1,
          });
        }
        setDeletingCategory(null);
        router.refresh();
      }
    } catch (err: any) {
      showNotification(err.message || "Failed to delete category", "error");
    } finally {
      setIsDeletingCategory(false);
    }
  };

  const executeToggleIsolation = async (targetId: number | null) => {
    setIsUpdatingIsolation(true);
    try {
      const res = await toggleCategoryIsolationAction(targetId);
      if (res.error) {
        showNotification(res.error, "error");
      } else {
        const cat = categoryData?.categories.find((c) => c.id === targetId);
        const name = cat ? cat.name : null;
        if (targetId) {
          showNotification(`Category "${name}" is now Isolated! The application is operating strictly on this category.`, "success");
        } else {
          showNotification("Category isolation cleared. Standard all-categories mode restored.", "success");
        }

        if (categoryData) {
          setCategoryData({
            ...categoryData,
            isolatedCategoryId: targetId,
            isolatedCategoryName: name,
            categories: categoryData.categories.map((c) => ({
              ...c,
              isIsolated: c.id === targetId,
            })),
          });
        }
        setConfirmIsolationModal({ open: false, targetCategoryId: null, targetCategoryName: null });
        router.refresh();
      }
    } catch (err: any) {
      showNotification(err.message || "Failed to toggle isolation", "error");
    } finally {
      setIsUpdatingIsolation(false);
    }
  };

  const activeIsolatedCategory = useMemo(() => {
    if (!categoryData?.isolatedCategoryId) return null;
    return categoryData.categories.find((c) => c.id === categoryData.isolatedCategoryId) || {
      id: categoryData.isolatedCategoryId,
      name: categoryData.isolatedCategoryName || "Isolated Category",
      productCount: 0,
      isIsolated: true,
    };
  }, [categoryData]);

  return (
    <div className="flex flex-col h-full bg-[#0A0A0A]">
      {/* Header */}
      <div className="p-4 sm:p-6 border-b border-[#1F1F1F]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#F5F5F5] flex items-center gap-2.5">
              <Settings2 className="w-6 h-6 text-orange-500" />
              Settings
            </h2>
            <p className="text-[#A3A3A3] text-xs sm:text-sm mt-1">
              Manage your business profile, categories, POS preferences, and security.
            </p>
          </div>

          {categoryData?.isolatedCategoryId && (
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-orange-500/10 border border-orange-500/30 text-orange-400 text-xs font-semibold shadow-[0_0_15px_rgba(249,115,22,0.15)] animate-pulse">
              <Zap className="w-3.5 h-3.5 text-orange-400 fill-orange-400" />
              <span>Isolated: {categoryData.isolatedCategoryName || "Active"}</span>
            </div>
          )}
        </div>
      </div>
      
      <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
        {/* Sidebar Navigation */}
        <div className="w-full md:w-64 border-b md:border-b-0 md:border-r border-[#1F1F1F] bg-[#111111] p-3 sm:p-4 space-y-1.5 shrink-0">
          <div className="flex md:flex-col overflow-x-auto custom-scrollbar gap-1 md:gap-1.5 pb-1 md:pb-0">
            <button
              onClick={() => setActiveTab("general")}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === "general" 
                  ? "bg-orange-500/15 text-orange-400 shadow-[inset_0_0_12px_rgba(249,115,22,0.06)] border border-orange-500/20" 
                  : "text-[#A3A3A3] hover:bg-[#1A1A1A] hover:text-[#F5F5F5] border border-transparent"
              }`}
            >
              <Building2 className="w-4 h-4 shrink-0" />
              General
            </button>

            {/* Categories Menu Tab — Restricted to SUPERADMIN */}
            {isSuperAdmin && (
              <button
                onClick={() => setActiveTab("categories")}
                className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === "categories" 
                    ? "bg-orange-500/15 text-orange-400 shadow-[inset_0_0_12px_rgba(249,115,22,0.06)] border border-orange-500/20" 
                    : "text-[#A3A3A3] hover:bg-[#1A1A1A] hover:text-[#F5F5F5] border border-transparent"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Tags className="w-4 h-4 shrink-0" />
                  <span>Categories</span>
                </div>
                {categoryData?.isolatedCategoryId && (
                  <span className="w-2 h-2 rounded-full bg-orange-500 animate-ping" />
                )}
              </button>
            )}

            <button
              onClick={() => setActiveTab("printer")}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === "printer" 
                  ? "bg-orange-500/15 text-orange-400 shadow-[inset_0_0_12px_rgba(249,115,22,0.06)] border border-orange-500/20" 
                  : "text-[#A3A3A3] hover:bg-[#1A1A1A] hover:text-[#F5F5F5] border border-transparent"
              }`}
            >
              <Printer className="w-4 h-4 shrink-0" />
              Printer & POS
            </button>

            <button
              onClick={() => setActiveTab("security")}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === "security" 
                  ? "bg-orange-500/15 text-orange-400 shadow-[inset_0_0_12px_rgba(249,115,22,0.06)] border border-orange-500/20" 
                  : "text-[#A3A3A3] hover:bg-[#1A1A1A] hover:text-[#F5F5F5] border border-transparent"
              }`}
            >
              <Shield className="w-4 h-4 shrink-0" />
              Security
            </button>
          </div>
        </div>

        {/* Main Content Area */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 md:p-8 custom-scrollbar">
          <div className="max-w-4xl mx-auto">
            {/* Save / Feedback Message */}
            {saveMessage && (
              <div className={`mb-6 p-4 rounded-xl flex items-center gap-3 ${
                saveStatus === "error" 
                  ? "bg-red-500/10 text-red-400 border border-red-500/20" 
                  : "bg-green-500/10 text-green-400 border border-green-500/20"
              } animate-[fadeInDown_0.2s_ease-out]`}>
                {saveStatus === "error" ? <AlertCircle className="w-5 h-5 shrink-0" /> : <CheckCircle2 className="w-5 h-5 shrink-0" />}
                <span className="font-medium text-sm">{saveMessage}</span>
              </div>
            )}

            {/* TAB: Categories & Isolation */}
            {activeTab === "categories" && isSuperAdmin && (
              <div className="space-y-6 sm:space-y-8 animate-[fadeIn_0.3s_ease-out]">
                {/* 1. Category Isolation Hero Card */}
                <section className={`relative rounded-2xl p-5 sm:p-6 border overflow-hidden transition-all duration-300 ${
                  activeIsolatedCategory
                    ? "bg-gradient-to-br from-orange-950/20 via-[#161311] to-[#121215] border-orange-500/40 shadow-[0_0_30px_rgba(249,115,22,0.08)]"
                    : "bg-[#111114] border-[#222227]"
                }`}>
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                    <div className="space-y-2 max-w-xl">
                      <div className="flex items-center gap-2">
                        <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
                          activeIsolatedCategory
                            ? "bg-orange-500/20 text-orange-400 border border-orange-500/40"
                            : "bg-[#1E1E24] text-[#A1A1AA] border border-[#2E2E36]"
                        }`}>
                          <Zap className={`w-3.5 h-3.5 ${activeIsolatedCategory ? "text-orange-400 fill-orange-400" : "text-[#71717A]"}`} />
                          {activeIsolatedCategory ? "ISOLATION ACTIVE" : "STANDARD OPERATION"}
                        </span>
                        <span className="text-xs text-[#71717A]">Superadmin Exclusive</span>
                      </div>

                      <h3 className="text-lg sm:text-xl font-bold text-[#FAFAFA] flex items-center gap-2">
                        Category Isolation Mode
                      </h3>
                      
                      <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed">
                        {activeIsolatedCategory ? (
                          <>
                            The store is currently locked to operate strictly on products under{" "}
                            <span className="text-orange-400 font-semibold underline decoration-orange-500/40">
                              {activeIsolatedCategory.name}
                            </span>
                            . All staff, POS terminals, and product catalogs will only display and sell products from this category.
                          </>
                        ) : (
                          "When enabled, the entire application operates strictly on the selected category's products. All other products are isolated until standard mode is restored."
                        )}
                      </p>
                    </div>

                    {/* Quick Isolation Control Box */}
                    <div className="bg-[#18181C] border border-[#27272F] p-4 rounded-xl flex flex-col gap-3 min-w-[280px]">
                      <label className="text-xs font-semibold text-[#A1A1AA] uppercase tracking-wider">
                        Select Category to Isolate
                      </label>

                      <div className="flex items-center gap-2">
                        <select
                          value={selectedIsolateDropdown}
                          onChange={(e) => setSelectedIsolateDropdown(e.target.value)}
                          className="flex-1 bg-[#121215] border border-[#2E2E36] rounded-xl px-3 py-2 text-sm text-[#FAFAFA] focus:outline-none focus:border-orange-500"
                        >
                          <option value="NONE">-- None (All Categories) --</option>
                          {categoryData?.categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.productCount} products)
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        {selectedIsolateDropdown !== "NONE" ? (
                          <button
                            type="button"
                            onClick={() => {
                              const targetId = parseInt(selectedIsolateDropdown, 10);
                              const targetCat = categoryData?.categories.find((c) => c.id === targetId);
                              setConfirmIsolationModal({
                                open: true,
                                targetCategoryId: targetId,
                                targetCategoryName: targetCat?.name || "Selected Category",
                              });
                            }}
                            disabled={isUpdatingIsolation || selectedIsolateDropdown === String(categoryData?.isolatedCategoryId)}
                            className="flex-1 py-2 px-3 rounded-lg text-xs font-semibold bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-400 hover:to-orange-500 text-white shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-1.5"
                          >
                            <Zap className="w-3.5 h-3.5" />
                            {selectedIsolateDropdown === String(categoryData?.isolatedCategoryId)
                              ? "Currently Isolated"
                              : "Apply Isolation"}
                          </button>
                        ) : null}

                        {activeIsolatedCategory && (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmIsolationModal({
                                open: true,
                                targetCategoryId: null,
                                targetCategoryName: null,
                              });
                            }}
                            disabled={isUpdatingIsolation}
                            className="py-2 px-3 rounded-lg text-xs font-semibold bg-[#222228] hover:bg-[#2A2A32] text-[#E4E4E7] transition-all cursor-pointer flex items-center justify-center gap-1.5"
                          >
                            <X className="w-3.5 h-3.5 text-red-400" />
                            Disable Isolation
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </section>

                {/* 2. Categories Management Table */}
                <section className="bg-[#111114] border border-[#1F1F24] rounded-2xl p-5 sm:p-6 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h3 className="text-lg font-bold text-[#F5F5F5] flex items-center gap-2">
                        <Tags className="w-5 h-5 text-orange-500" />
                        Product Categories
                      </h3>
                      <p className="text-xs text-[#A1A1AA] mt-0.5">
                        {categoryData?.totalCategories || 0} categories organizing {categoryData?.totalProducts || 0} total catalog products.
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="relative">
                        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#71717A]" />
                        <input
                          type="text"
                          placeholder="Search categories..."
                          value={categorySearch}
                          onChange={(e) => setCategorySearch(e.target.value)}
                          className="w-40 sm:w-56 bg-[#18181C] border border-[#27272F] rounded-xl pl-9 pr-3 py-1.5 text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-orange-500"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setNewCategoryName("");
                          setIsAddModalOpen(true);
                        }}
                        className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-400 hover:to-orange-500 text-white shadow-sm hover:shadow-[0_0_15px_rgba(249,115,22,0.3)] transition-all cursor-pointer shrink-0"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Add Category</span>
                      </button>
                    </div>
                  </div>

                  {/* Desktop Table View */}
                  <div className="hidden sm:block overflow-x-auto border border-[#222227] rounded-xl">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-[#18181C] border-b border-[#222227] text-xs font-semibold text-[#A1A1AA] uppercase tracking-wider">
                        <tr>
                          <th className="px-4 py-3">Category Name</th>
                          <th className="px-4 py-3">ID</th>
                          <th className="px-4 py-3">Products</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1F1F24]">
                        {filteredCategories.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="text-center py-8 text-[#71717A] text-xs">
                              {categorySearch ? `No categories found matching "${categorySearch}"` : "No categories found. Click 'Add Category' to create one."}
                            </td>
                          </tr>
                        ) : (
                          filteredCategories.map((c) => (
                            <tr key={c.id} className="hover:bg-[#16161A] transition-colors group">
                              <td className="px-4 py-3.5 font-medium text-[#FAFAFA]">
                                <div className="flex items-center gap-2">
                                  <span>{c.name}</span>
                                  {c.isIsolated && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">
                                      <Zap className="w-2.5 h-2.5 fill-orange-400" />
                                      ISOLATED
                                    </span>
                                  )}
                                </div>
                              </td>

                              <td className="px-4 py-3.5 text-[#71717A] text-xs font-mono">
                                #{c.id}
                              </td>

                              <td className="px-4 py-3.5 text-[#A1A1AA] text-xs">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#1F1F24] text-[#D4D4D8] font-mono text-xs">
                                  {c.productCount} {c.productCount === 1 ? "product" : "products"}
                                </span>
                              </td>

                              <td className="px-4 py-3.5 text-xs">
                                {c.isIsolated ? (
                                  <span className="text-orange-400 font-semibold flex items-center gap-1.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-orange-400 animate-pulse" />
                                    Active Target
                                  </span>
                                ) : (
                                  <span className="text-[#71717A]">Normal</span>
                                )}
                              </td>

                              <td className="px-4 py-3.5 text-right">
                                <div className="flex items-center justify-end gap-1.5">
                                  {/* Quick Isolate Button */}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (c.isIsolated) {
                                        setConfirmIsolationModal({
                                          open: true,
                                          targetCategoryId: null,
                                          targetCategoryName: null,
                                        });
                                      } else {
                                        setConfirmIsolationModal({
                                          open: true,
                                          targetCategoryId: c.id,
                                          targetCategoryName: c.name,
                                        });
                                      }
                                    }}
                                    title={c.isIsolated ? "Click to clear isolation" : "Isolate this category"}
                                    className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1 ${
                                      c.isIsolated
                                        ? "bg-orange-500/20 text-orange-400 border border-orange-500/40 hover:bg-orange-500/30"
                                        : "bg-[#1C1C22] text-[#A1A1AA] hover:bg-[#25252E] hover:text-[#FAFAFA]"
                                    }`}
                                  >
                                    <Zap className="w-3 h-3" />
                                    <span>{c.isIsolated ? "Isolated" : "Isolate"}</span>
                                  </button>

                                  {/* Edit Button */}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingCategory(c);
                                      setEditCategoryName(c.name);
                                    }}
                                    title="Edit Category Name"
                                    className="p-1.5 rounded-lg text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-[#222228] transition-colors cursor-pointer"
                                  >
                                    <Edit2 className="w-3.5 h-3.5" />
                                  </button>

                                  {/* Delete Button */}
                                  <button
                                    type="button"
                                    onClick={() => setDeletingCategory(c)}
                                    title="Delete Category"
                                    className="p-1.5 rounded-lg text-[#71717A] hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards View */}
                  <div className="sm:hidden space-y-3">
                    {filteredCategories.length === 0 ? (
                      <div className="text-center py-6 text-[#71717A] text-xs">
                        {categorySearch ? `No categories found matching "${categorySearch}"` : "No categories found."}
                      </div>
                    ) : (
                      filteredCategories.map((c) => (
                        <div
                          key={c.id}
                          className={`p-4 rounded-xl border space-y-3 ${
                            c.isIsolated
                              ? "bg-orange-950/20 border-orange-500/30"
                              : "bg-[#16161A] border-[#222227]"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-1.5">
                                <h4 className="font-semibold text-sm text-[#FAFAFA]">{c.name}</h4>
                                {c.isIsolated && (
                                  <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30">
                                    ISOLATED
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] text-[#71717A]">ID #{c.id}</span>
                            </div>

                            <span className="px-2 py-0.5 rounded-md bg-[#222228] text-xs font-mono text-[#D4D4D8]">
                              {c.productCount} prods
                            </span>
                          </div>

                          <div className="flex items-center justify-between pt-2 border-t border-[#222227]">
                            <button
                              type="button"
                              onClick={() => {
                                if (c.isIsolated) {
                                  setConfirmIsolationModal({
                                    open: true,
                                    targetCategoryId: null,
                                    targetCategoryName: null,
                                  });
                                } else {
                                  setConfirmIsolationModal({
                                    open: true,
                                    targetCategoryId: c.id,
                                    targetCategoryName: c.name,
                                  });
                                }
                              }}
                              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer flex items-center gap-1.5 ${
                                c.isIsolated
                                  ? "bg-orange-500/20 text-orange-400 border border-orange-500/40"
                                  : "bg-[#222228] text-[#A1A1AA]"
                              }`}
                            >
                              <Zap className="w-3.5 h-3.5" />
                              {c.isIsolated ? "Isolated" : "Isolate"}
                            </button>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCategory(c);
                                  setEditCategoryName(c.name);
                                }}
                                className="p-2 rounded-lg text-[#A1A1AA] hover:text-[#FAFAFA] bg-[#222228]"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletingCategory(c)}
                                className="p-2 rounded-lg text-red-400 bg-red-500/10"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              </div>
            )}

            {/* TAB: General Settings */}
            {activeTab === "general" && (
              <div className="space-y-6 sm:space-y-8 animate-[fadeIn_0.3s_ease-out]">
                <section className="bg-[#111111] border border-[#1F1F1F] rounded-xl p-5 sm:p-6">
                  <h3 className="text-base sm:text-lg font-semibold text-[#F5F5F5] mb-5 sm:mb-6 flex items-center gap-2">
                    <Building2 className="w-5 h-5 text-orange-500" />
                    Business Profile
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
                    <div className="space-y-2">
                      <label className="block text-xs sm:text-sm font-medium text-[#A3A3A3]">Business Name</label>
                      <input
                        type="text"
                        value={businessName}
                        onChange={(e) => setBusinessName(e.target.value)}
                        className="w-full ds-input"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="block text-xs sm:text-sm font-medium text-[#A3A3A3]">Phone Number</label>
                      <input
                        type="text"
                        value={businessPhone}
                        onChange={(e) => setBusinessPhone(e.target.value)}
                        className="w-full ds-input"
                      />
                    </div>
                    <div className="space-y-2 md:col-span-2">
                      <label className="block text-xs sm:text-sm font-medium text-[#A3A3A3]">Business Address</label>
                      <textarea
                        value={businessAddress}
                        onChange={(e) => setBusinessAddress(e.target.value)}
                        rows={2}
                        className="w-full ds-input resize-none"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="block text-xs sm:text-sm font-medium text-[#A3A3A3]">GSTIN (Optional)</label>
                      <input
                        type="text"
                        value={gstin}
                        onChange={(e) => setGstin(e.target.value)}
                        className="w-full ds-input uppercase"
                      />
                    </div>
                  </div>
                </section>

                <section className="bg-[#111111] border border-[#1F1F1F] rounded-xl p-5 sm:p-6">
                  <h3 className="text-base sm:text-lg font-semibold text-[#F5F5F5] mb-5 sm:mb-6 flex items-center gap-2">
                    <CreditCard className="w-5 h-5 text-orange-500" />
                    Payment Preferences
                  </h3>
                  <div className="space-y-4 sm:space-y-6">
                    <div className="space-y-2 max-w-md">
                      <label className="block text-xs sm:text-sm font-medium text-[#A3A3A3]">Store UPI ID</label>
                      <input
                        type="text"
                        value={upiId}
                        onChange={(e) => setUpiId(e.target.value)}
                        placeholder="merchant@upi"
                        className="w-full ds-input"
                      />
                      <p className="text-xs text-[#737373]">Used to generate QR codes for customer payments.</p>
                    </div>
                  </div>
                </section>

                <div className="flex justify-end pt-2">
                  <button
                    onClick={handleSaveGeneral}
                    className="ds-btn-primary flex items-center gap-2 text-xs sm:text-sm"
                  >
                    <Save className="w-4 h-4" />
                    Save Changes
                  </button>
                </div>
              </div>
            )}

            {/* TAB: Printer & POS Settings */}
            {activeTab === "printer" && (
              <div className="space-y-6 sm:space-y-8 animate-[fadeIn_0.3s_ease-out]">
                <section className="bg-[#111111] border border-[#1F1F1F] rounded-xl p-5 sm:p-6">
                  <h3 className="text-base sm:text-lg font-semibold text-[#F5F5F5] mb-5 sm:mb-6 flex items-center gap-2">
                    <Printer className="w-5 h-5 text-orange-500" />
                    Receipt Settings
                  </h3>
                  <div className="space-y-5 max-w-md">
                    <div className="space-y-2">
                      <label className="block text-xs sm:text-sm font-medium text-[#A3A3A3]">Default Page Size</label>
                      <select
                        value={pageSize}
                        onChange={(e) => setPageSize(e.target.value as "a4" | "a5")}
                        className="w-full ds-select"
                      >
                        <option value="a4">A4 (210 x 297 mm)</option>
                        <option value="a5">A5 (148 x 210 mm)</option>
                      </select>
                    </div>
                    
                    <div className="flex items-center gap-3 bg-[#1A1A1A] p-4 rounded-lg border border-[#2A2A2A]">
                      <input
                        type="checkbox"
                        id="autoPrint"
                        checked={autoPrint}
                        onChange={(e) => setAutoPrint(e.target.checked)}
                        className="w-5 h-5 rounded border-[#2A2A2A] bg-[#111111] text-orange-500 focus:ring-orange-500/50 cursor-pointer"
                      />
                      <label htmlFor="autoPrint" className="flex-1 cursor-pointer">
                        <div className="text-sm font-medium text-[#F5F5F5]">Auto-print receipts</div>
                        <div className="text-xs text-[#A3A3A3]">Automatically print when an order is completed</div>
                      </label>
                    </div>
                  </div>
                </section>

                <section className="bg-[#111111] border border-[#1F1F1F] rounded-xl p-5 sm:p-6">
                  <h3 className="text-base sm:text-lg font-semibold text-[#F5F5F5] mb-5 sm:mb-6 flex items-center gap-2">
                    <Printer className="w-5 h-5 text-orange-500" />
                    Hardware Connection
                  </h3>
                  
                  {!usbSupported ? (
                    <div className="flex items-start gap-3 p-4 bg-orange-500/10 border border-orange-500/20 rounded-lg">
                      <AlertCircle className="w-5 h-5 text-orange-500 shrink-0 mt-0.5" />
                      <div className="text-xs sm:text-sm text-[#F5F5F5]">
                        {!isSecure ? (
                          <>
                            <span className="font-semibold block mb-1">Network Access Detected</span>
                            Hardware printer detection requires a secure context. Because you are accessing the app over a local network IP instead of <span className="font-mono text-orange-400 bg-[#0A0A0A] px-1 py-0.5 rounded">localhost</span>, this feature is disabled. Your system print dialog will still work.
                          </>
                        ) : (
                          "Your browser doesn't support WebUSB detection. Your system print dialog will be used instead."
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4 max-w-md">
                      {printerConnected ? (
                        <div className="flex items-center gap-3 p-4 bg-green-500/10 border border-green-500/20 rounded-lg">
                          <CheckCircle2 className="w-5 h-5 text-green-500 shrink-0" />
                          <div>
                            <div className="text-sm font-medium text-green-500">Printer Connected</div>
                            <div className="text-xs text-green-500/70">{printerName || "USB Printer Active"}</div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-3 p-4 bg-[#1A1A1A] border border-[#2A2A2A] rounded-lg">
                          <AlertCircle className="w-5 h-5 text-[#A3A3A3] shrink-0" />
                          <div className="text-xs sm:text-sm text-[#A3A3A3]">
                            No hardware printer detected.
                          </div>
                        </div>
                      )}

                      <button
                        onClick={requestPrinter}
                        className="w-full py-2.5 px-4 bg-[#1A1A1A] hover:bg-[#2A2A2A] text-[#F5F5F5] text-xs sm:text-sm font-medium rounded-lg border border-[#2A2A2A] transition-colors cursor-pointer"
                      >
                        Detect USB Printer
                      </button>
                      <p className="text-xs text-[#737373] text-center">
                        Requires a direct USB connection to this device.
                      </p>
                    </div>
                  )}
                </section>

                <div className="flex justify-end pt-2">
                  <button
                    onClick={handleSavePrinter}
                    className="ds-btn-primary flex items-center gap-2 text-xs sm:text-sm"
                  >
                    <Save className="w-4 h-4" />
                    Save Changes
                  </button>
                </div>
              </div>
            )}

            {/* TAB: Security Settings */}
            {activeTab === "security" && (
              <div className="space-y-6 sm:space-y-8 animate-[fadeIn_0.3s_ease-out]">
                <section className="bg-[#111111] border border-[#1F1F1F] rounded-xl p-5 sm:p-6">
                  <h3 className="text-base sm:text-lg font-semibold text-[#F5F5F5] mb-5 sm:mb-6 flex items-center gap-2">
                    <Shield className="w-5 h-5 text-orange-500" />
                    Change Password
                  </h3>
                  <div className="space-y-4 max-w-md">
                    <div className="space-y-2">
                      <label className="block text-xs sm:text-sm font-medium text-[#A3A3A3]">Current Password</label>
                      <input
                        type="password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="w-full ds-input"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="block text-xs sm:text-sm font-medium text-[#A3A3A3]">New Password</label>
                      <input
                        type="password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full ds-input"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="block text-xs sm:text-sm font-medium text-[#A3A3A3]">Confirm New Password</label>
                      <input
                        type="password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full ds-input"
                      />
                    </div>
                  </div>
                </section>

                <div className="flex justify-end pt-2">
                  <button
                    onClick={handleSaveSecurity}
                    disabled={!currentPassword || !newPassword || !confirmPassword}
                    className="ds-btn-primary flex items-center gap-2 text-xs sm:text-sm disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    Update Password
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* --- MODAL: Add Category --- */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-[fadeIn_0.15s_ease-out]">
          <div className="bg-[#121215] border border-[#27272F] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-5 animate-[scaleUp_0.15s_ease-out]">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#FAFAFA] flex items-center gap-2">
                <Plus className="w-5 h-5 text-orange-500" />
                Add New Category
              </h3>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1 rounded-lg text-[#71717A] hover:text-[#FAFAFA] hover:bg-[#1C1C22]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateCategory} className="space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#A1A1AA] uppercase tracking-wider">
                  Category Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. MAKHAR, IDOLS, CHHATRI..."
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  autoFocus
                  required
                  className="w-full bg-[#18181C] border border-[#2E2E36] rounded-xl px-4 py-2.5 text-sm text-[#FAFAFA] focus:outline-none focus:border-orange-500"
                />
                <p className="text-[11px] text-[#71717A]">
                  Must be unique. Standardizing to uppercase or clean title case is recommended.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium text-[#A1A1AA] hover:bg-[#1E1E24] hover:text-[#FAFAFA] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isAddingCategory || !newCategoryName.trim()}
                  className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-400 hover:to-orange-500 text-white shadow-sm transition-all disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isAddingCategory ? "Creating..." : "Create Category"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- MODAL: Edit Category --- */}
      {editingCategory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-[fadeIn_0.15s_ease-out]">
          <div className="bg-[#121215] border border-[#27272F] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-5 animate-[scaleUp_0.15s_ease-out]">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#FAFAFA] flex items-center gap-2">
                <Edit2 className="w-5 h-5 text-orange-500" />
                Edit Category
              </h3>
              <button
                type="button"
                onClick={() => setEditingCategory(null)}
                className="p-1 rounded-lg text-[#71717A] hover:text-[#FAFAFA] hover:bg-[#1C1C22]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUpdateCategory} className="space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#A1A1AA] uppercase tracking-wider">
                  Category Name
                </label>
                <input
                  type="text"
                  value={editCategoryName}
                  onChange={(e) => setEditCategoryName(e.target.value)}
                  autoFocus
                  required
                  className="w-full bg-[#18181C] border border-[#2E2E36] rounded-xl px-4 py-2.5 text-sm text-[#FAFAFA] focus:outline-none focus:border-orange-500"
                />
                <p className="text-[11px] text-[#71717A]">
                  Renaming will automatically update all {editingCategory.productCount} associated products and cached filters.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingCategory(null)}
                  className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium text-[#A1A1AA] hover:bg-[#1E1E24] hover:text-[#FAFAFA] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdatingCategory || !editCategoryName.trim()}
                  className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-400 hover:to-orange-500 text-white shadow-sm transition-all disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isUpdatingCategory ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- MODAL: Delete Category Guardrail --- */}
      {deletingCategory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-[fadeIn_0.15s_ease-out]">
          <div className="bg-[#121215] border border-[#27272F] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-5 animate-[scaleUp_0.15s_ease-out]">
            <div className="flex items-center gap-3 text-red-400">
              <div className="w-10 h-10 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-red-500" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[#FAFAFA]">Delete Category</h3>
                <p className="text-xs text-[#A1A1AA]">Confirmation & Safety Guardrail</p>
              </div>
            </div>

            {/* Check if products exist in category */}
            {deletingCategory.productCount > 0 ? (
              <div className="space-y-4">
                <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm text-[#F5F5F5] space-y-1">
                    <p className="font-semibold text-amber-400">Deletion Blocked</p>
                    <p className="text-[#A1A1AA]">
                      Category <strong className="text-[#FAFAFA]">"{deletingCategory.name}"</strong> cannot be deleted because it is currently assigned to{" "}
                      <strong className="text-orange-400">{deletingCategory.productCount} product{deletingCategory.productCount > 1 ? "s" : ""}</strong>.
                    </p>
                    <p className="text-[#71717A] text-[11px] pt-1">
                      Please reassign or delete these products first from the Products catalog before removing this category.
                    </p>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setDeletingCategory(null)}
                    className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium bg-[#1F1F24] hover:bg-[#282830] text-[#FAFAFA] transition-colors"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : deletingCategory.isIsolated ? (
              <div className="space-y-4">
                <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm text-[#F5F5F5] space-y-1">
                    <p className="font-semibold text-amber-400">Currently Isolated</p>
                    <p className="text-[#A1A1AA]">
                      Cannot delete <strong className="text-[#FAFAFA]">"{deletingCategory.name}"</strong> while it is the active isolated category. Disable isolation first.
                    </p>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setDeletingCategory(null)}
                    className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium bg-[#1F1F24] hover:bg-[#282830] text-[#FAFAFA] transition-colors"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-xs sm:text-sm text-[#A1A1AA]">
                  Are you sure you want to delete category <strong className="text-[#FAFAFA]">"{deletingCategory.name}"</strong>? This action cannot be undone.
                </p>

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setDeletingCategory(null)}
                    className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium text-[#A1A1AA] hover:bg-[#1E1E24] hover:text-[#FAFAFA] transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteCategory}
                    disabled={isDeletingCategory}
                    className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-red-600 hover:bg-red-500 text-white shadow-sm transition-all disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                  >
                    {isDeletingCategory ? "Deleting..." : "Delete Category"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* --- MODAL: Confirm Isolation Change --- */}
      {confirmIsolationModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-[fadeIn_0.15s_ease-out]">
          <div className="bg-[#121215] border border-[#27272F] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-5 animate-[scaleUp_0.15s_ease-out]">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-orange-500/10 border border-orange-500/20 flex items-center justify-center shrink-0">
                <Zap className="w-5 h-5 text-orange-500" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[#FAFAFA]">
                  {confirmIsolationModal.targetCategoryId ? "Enable Category Isolation" : "Disable Category Isolation"}
                </h3>
                <p className="text-xs text-[#A1A1AA]">Store-Wide Application Impact</p>
              </div>
            </div>

            <div className="text-xs sm:text-sm text-[#A1A1AA] space-y-2 leading-relaxed">
              {confirmIsolationModal.targetCategoryId ? (
                <>
                  <p>
                    You are about to isolate category{" "}
                    <strong className="text-orange-400 font-bold">
                      "{confirmIsolationModal.targetCategoryName}"
                    </strong>
                    .
                  </p>
                  <p className="p-3 bg-orange-500/10 border border-orange-500/20 rounded-xl text-xs text-[#F5F5F5]">
                    ⚡ <strong>Effect:</strong> The application will exclusively show and operate on products in this category. Staff at POS terminals and catalog browsers will only see products from "{confirmIsolationModal.targetCategoryName}".
                  </p>
                </>
              ) : (
                <>
                  <p>
                    You are about to restore <strong className="text-[#FAFAFA]">Standard Mode (All Categories)</strong>.
                  </p>
                  <p className="p-3 bg-[#1C1C22] border border-[#2B2B34] rounded-xl text-xs text-[#A1A1AA]">
                    Products across all categories will once again be visible and sellable throughout the system.
                  </p>
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmIsolationModal({ open: false, targetCategoryId: null, targetCategoryName: null })}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium text-[#A1A1AA] hover:bg-[#1E1E24] hover:text-[#FAFAFA] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => executeToggleIsolation(confirmIsolationModal.targetCategoryId)}
                disabled={isUpdatingIsolation}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-400 hover:to-orange-500 text-white shadow-sm transition-all disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
              >
                {isUpdatingIsolation
                  ? "Applying..."
                  : confirmIsolationModal.targetCategoryId
                  ? "Yes, Isolate Category"
                  : "Yes, Restore All Categories"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
