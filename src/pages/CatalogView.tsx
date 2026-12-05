import { useEffect, useState } from 'react';
import { api, Brand, Category, InventoryMovement, InventoryTransfer, Location, Product, PurchaseOrder, Settings, Supplier, getUploadsBase } from '../api/client';
import PhotoPicker from '../components/PhotoPicker';
import Modal from '../components/Modal';
import SearchableSelect, { type SearchableOption } from '../components/SearchableSelect';

type Props = {
  products: Product[];
  categories: Category[];
  symbol: string;
  settings: Settings | null;
  canProducts: boolean;
  canCategories: boolean;
  onChanged: () => Promise<void>;
};

const emptyProduct = {
  id: '',
  name: '',
  brand: '',
  price: '',
  priceWithVat: '',
  reorderLevel: '0',
  sku: '',
  barcode: '',
  category: '',
  trackStock: true,
  img: '',
};

export default function CatalogView({
  products,
  categories,
  symbol,
  settings,
  canProducts,
  canCategories,
  onChanged,
}: Props) {
  const [tab, setTab] = useState<'products' | 'categories' | 'inventory' | 'purchasing'>(
    canProducts ? 'products' : 'categories'
  );
  const [purchasingTab, setPurchasingTab] = useState<'orders' | 'receiving' | 'suppliers' | 'transfers' | 'locations'>('orders');
  const [purchasingModal, setPurchasingModal] = useState<'order' | 'direct-receipt' | 'supplier' | 'transfer' | 'location' | null>(null);
  const [catalogModal, setCatalogModal] = useState<'product' | 'category' | 'stock' | null>(null);
  const [list, setList] = useState(products);
  const [movementProducts, setMovementProducts] = useState(products);
  const [cats, setCats] = useState(categories);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [form, setForm] = useState(emptyProduct);
  const [brandWarning, setBrandWarning] = useState<{ name: string; similar: { id: number; name: string; score: number }[] } | null>(null);
  const [catName, setCatName] = useState('');
  const [editCatId, setEditCatId] = useState<number | null>(null);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [brandBusy, setBrandBusy] = useState(false);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [movementForm, setMovementForm] = useState({ productId: '', type: 'adjust' as 'adjust' | 'remove' | 'opening', quantity: '', reason: '', removalReason: '', unitCost: '' });
  const [productSearch, setProductSearch] = useState('');
  const [showProductOptions, setShowProductOptions] = useState(false);
  const [highlightedProduct, setHighlightedProduct] = useState(-1);
  const [movementFilter, setMovementFilter] = useState('');
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [openingCostOrder, setOpeningCostOrder] = useState<PurchaseOrder | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [transfers, setTransfers] = useState<InventoryTransfer[]>([]);
  const [movementLocationId, setMovementLocationId] = useState(1);
  const [poLocationId, setPoLocationId] = useState(1);
  const [directReceiptLocationId, setDirectReceiptLocationId] = useState(1);
  const [newLocationName, setNewLocationName] = useState('');
  const [transferForm, setTransferForm] = useState({ source: 1, destination: 1, productId: '', quantity: '1', reason: '' });
  const [supplierName, setSupplierName] = useState('');
  const [supplierContact, setSupplierContact] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [supplierEmail, setSupplierEmail] = useState('');
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poProductId, setPoProductId] = useState('');
  const [poQuantity, setPoQuantity] = useState('1');
  const [poUnitCost, setPoUnitCost] = useState('');
  const [poLines, setPoLines] = useState<{ product_id: number; quantity: number; unit_cost: number; name: string }[]>([]);
  const [directReceipt, setDirectReceipt] = useState({ supplierId: '', productId: '', quantity: '1', unitCost: '', reference: '' });
  const uploads = getUploadsBase();
  const taxRate = settings?.charge_tax ? Math.max(0, Number(settings.percentage) || 0) : 0;
  const taxFactor = 1 + taxRate / 100;
  const taxLabel = settings?.tax?.trim() || 'VAT';
  const selectedMovementProduct = list.find((product) => product.id === Number(movementForm.productId));
  const selectedLocationProduct = movementProducts.find((product) => product.id === Number(movementForm.productId));
  const trackedProducts = list.filter((product) => product.stock && !product.archived);
  const productOptions: SearchableOption[] = trackedProducts.map((product) => ({
    value: String(product.id),
    label: product.name,
    detail: [product.brand, product.sku && `SKU ${product.sku}`, product.barcode && `Barcode ${product.barcode}`, `ID ${product.id}`].filter(Boolean).join(' · '),
    searchText: `${product.id} ${product.brand ?? ''} ${product.sku ?? ''} ${product.barcode ?? ''}`,
  }));
  const supplierOptions: SearchableOption[] = suppliers.map((supplier) => ({
    value: String(supplier.id),
    label: supplier.name,
    detail: supplier.contact || supplier.phone || undefined,
    searchText: `${supplier.contact} ${supplier.phone} ${supplier.email} ${supplier.id}`,
  }));
  const locationOptions: SearchableOption[] = locations.map((location) => ({
    value: String(location.id),
    label: location.name,
    searchText: String(location.id),
  }));
  const categoryOptions: SearchableOption[] = cats.map((category) => ({
    value: category.name,
    label: category.name,
    searchText: String(category.id),
  }));
  const brandOptions: SearchableOption[] = brands.map((brand) => ({ value: brand.name, label: brand.name }));

  const updateProductPrice = (raw: string, inputIncludesVat: boolean) => {
    if (!raw.trim()) {
      setForm((current) => ({ ...current, price: '', priceWithVat: '' }));
      return;
    }
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount < 0) return;
    const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
    const basePrice = inputIncludesVat ? roundMoney(amount / taxFactor) : roundMoney(amount);
    const vatPrice = roundMoney(basePrice * taxFactor);
    setForm((current) => ({
      ...current,
      price: inputIncludesVat ? basePrice.toFixed(2) : raw,
      priceWithVat: inputIncludesVat ? raw : vatPrice.toFixed(2),
    }));
  };

  const saveBrand = async (name: string, allowSimilar = false) => {
    setBrandBusy(true);
    setError(null);
    try {
      const result = await api.createBrand({ name, ...(allowSimilar ? { allowSimilar: true } : {}) });
      if (result.warning) {
        setBrandWarning({ name, similar: result.similar || [] });
        return;
      }
      if (result.brand) {
        setBrands(await api.getBrands());
        setForm((current) => ({ ...current, brand: result.brand!.name }));
        setBrandWarning(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add brand');
    } finally {
      setBrandBusy(false);
    }
  };

  useEffect(() => {
    if (canProducts) api.getBrands().then(setBrands).catch((err) => setError(err.message));
  }, [canProducts]);
  useEffect(() => {
    api.getProducts(movementLocationId).then(setMovementProducts).catch((err) => setError(err.message));
  }, [movementLocationId]);
  const matchingMovementProducts = movementProducts
    .filter((product) => product.stock)
    .filter((product) => {
      const query = productSearch.trim().toLowerCase();
      return !query || `${product.name} ${product.brand || ''} ${product.sku || ''} ${product.barcode || ''} ${product.id}`.toLowerCase().includes(query);
    });

  const chooseMovementProduct = (product: Product) => {
    setMovementForm({ ...movementForm, productId: String(product.id), quantity: '', reason: '', unitCost: '' });
    setProductSearch([product.brand, product.name].filter(Boolean).join(' '));
    setShowProductOptions(false);
    setHighlightedProduct(-1);
  };

  useEffect(() => {
    setList(products);
    setCats(categories);
    setSelected((prev) => prev.filter((id) => products.some((p) => p.id === id)));
  }, [products, categories]);

  useEffect(() => {
    if (tab !== 'inventory' || !canProducts) return;
    api.getInventoryMovements().then(setMovements).catch((err) => setError(err.message));
  }, [tab, canProducts]);

  useEffect(() => {
    if (!canProducts) return;
    api.getLocations().then((rows) => {
      setLocations(rows);
      if (rows.length) { setMovementLocationId(rows[0].id); setPoLocationId(rows[0].id); setDirectReceiptLocationId(rows[0].id); setTransferForm((form) => ({ ...form, source: rows[0].id, destination: rows[1]?.id || rows[0].id })); }
    }).catch((err) => setError(err.message));
  }, [canProducts]);

  const refreshPurchasing = async () => {
    const [nextSuppliers, nextOrders, nextTransfers] = await Promise.all([api.getSuppliers(), api.getPurchaseOrders(), api.getInventoryTransfers()]);
    setSuppliers(nextSuppliers);
    setPurchaseOrders(nextOrders);
    setTransfers(nextTransfers);
    if (!poSupplierId && nextSuppliers.length) setPoSupplierId(String(nextSuppliers[0].id));
  };

  useEffect(() => {
    if (tab === 'purchasing' && canProducts) refreshPurchasing().catch((err) => setError(err.message));
  }, [tab, canProducts]);

  const saveSupplier = async () => {
    if (!supplierName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const supplier = await api.createSupplier({ name: supplierName.trim(), contact: supplierContact.trim(), phone: supplierPhone.trim(), email: supplierEmail.trim() });
      setSupplierName('');
      setSupplierContact('');
      setSupplierPhone('');
      setSupplierEmail('');
      setPoSupplierId(String(supplier.id));
      await refreshPurchasing();
      setPurchasingModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save supplier');
    } finally {
      setBusy(false);
    }
  };

  const saveLocation = async () => {
    if (!newLocationName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.createLocation(newLocationName.trim());
      setNewLocationName('');
      setLocations(await api.getLocations());
      await refreshPurchasing();
      setPurchasingModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create location');
    } finally {
      setBusy(false);
    }
  };

  const saveTransfer = async () => {
    if (!transferForm.productId || !transferForm.reason.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.createInventoryTransfer({
        source_location_id: transferForm.source,
        destination_location_id: transferForm.destination,
        reason: transferForm.reason.trim(),
        lines: [{ product_id: Number(transferForm.productId), quantity: Number(transferForm.quantity) }],
      });
      setTransferForm({ ...transferForm, reason: '', productId: '', quantity: '1' });
      await Promise.all([refreshPurchasing(), onChanged(), api.getInventoryMovements().then(setMovements)]);
      setPurchasingModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not transfer inventory');
    } finally {
      setBusy(false);
    }
  };

  const addPurchaseOrderLine = () => {
    const product = list.find((item) => item.id === Number(poProductId));
    const quantity = Number(poQuantity);
    const unitCost = Number(poUnitCost);
    if (!product || !Number.isInteger(quantity) || quantity < 1 || !Number.isFinite(unitCost) || unitCost < 0) {
      setError('Choose a product, whole-number quantity, and valid unit cost');
      return;
    }
    setPoLines((lines) => [...lines, { product_id: product.id, quantity, unit_cost: unitCost, name: product.name }]);
    setError(null);
    setPoProductId('');
    setPoQuantity('1');
    setPoUnitCost('');
  };

  const createPurchaseOrder = async () => {
    if (!poSupplierId || !poLines.length) return;
    setBusy(true);
    setError(null);
    try {
      await api.createPurchaseOrder({
        supplier_id: Number(poSupplierId),
        location_id: poLocationId,
        lines: poLines.map(({ product_id, quantity, unit_cost }) => ({ product_id, quantity, unit_cost })),
      });
      setPoLines([]);
      await refreshPurchasing();
      setPurchasingModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create purchase order');
    } finally {
      setBusy(false);
    }
  };

  const receivePurchaseOrder = async (order: PurchaseOrder) => {
    const remaining = order.lines.reduce((sum, line) => sum + line.ordered_quantity - line.received_quantity, 0);
    if (!remaining || !confirm(`Receive all ${remaining} remaining unit(s) on ${order.reference}?`)) return;
    setBusy(true);
    setError(null);
    setOpeningCostOrder(null);
    try {
      await api.receivePurchaseOrder(order.id, { note: 'Received against purchase order' });
      await Promise.all([onChanged(), refreshPurchasing(), api.getInventoryMovements().then(setMovements)]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not receive purchase order';
      setError(message);
      if (message.startsWith('Set the opening cost for ')) setOpeningCostOrder(order);
    } finally {
      setBusy(false);
    }
  };

  const openPurchaseOpeningCost = async (order: PurchaseOrder) => {
    setError(null);
    setBusy(true);
    try {
      const productRows = await api.getProducts(order.location_id);
      const product = order.lines
        .filter((line) => line.received_quantity < line.ordered_quantity)
        .map((line) => productRows.find((row) => row.id === line.product_id))
        .find((row) => row && Number(row.total_quantity) > 0 && !row.cost_initialized);
      if (!product) {
        setError('Could not find unvalued stock for this order. Refresh the products list and try again.');
        setOpeningCostOrder(null);
        return;
      }
      setMovementLocationId(order.location_id);
      setMovementProducts(productRows);
      setMovementForm({
        productId: String(product.id),
        type: 'opening',
        quantity: String(product.quantity),
        reason: `Opening cost before ${order.reference}`,
        removalReason: '',
        unitCost: '',
      });
      setProductSearch(product.name);
      setTab('inventory');
      setPurchasingModal(null);
      setCatalogModal('stock');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load product stock');
      setOpeningCostOrder(null);
    } finally {
      setBusy(false);
    }
  };

  const receiveWithoutOrder = async () => {
    const supplier = suppliers.find((item) => item.id === Number(directReceipt.supplierId));
    const product = list.find((item) => item.id === Number(directReceipt.productId));
    const quantity = Number(directReceipt.quantity);
    const unitCost = Number(directReceipt.unitCost);
    if (!supplier || !product || !Number.isInteger(quantity) || quantity < 1 || !Number.isFinite(unitCost) || unitCost < 0 || !directReceipt.reference.trim()) {
      setError('Choose a supplier and product, enter a valid quantity and unit cost, and add a delivery reference');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.recordInventoryMovement({
        product_id: product.id,
        location_id: directReceiptLocationId,
        type: 'receive',
        quantity,
        unit_cost: unitCost,
        reason: `${supplier.name} · ${directReceipt.reference.trim()}`,
      });
      setDirectReceipt({ ...directReceipt, productId: '', quantity: '1', unitCost: '', reference: '' });
      await Promise.all([onChanged(), api.getInventoryMovements().then(setMovements)]);
      setPurchasingModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not receive stock');
    } finally {
      setBusy(false);
    }
  };

  const saveProduct = async () => {
    if (!form.name.trim()) {
      setError('Name is required');
      return;
    }
    setError(null);
    const fd = new FormData();
    fd.append('id', form.id);
    fd.append('name', form.name.trim());
    fd.append('brand', form.brand.trim());
    fd.append('price', form.price || '0');
    fd.append('reorder_level', form.reorderLevel || '0');
    fd.append('sku', form.sku.trim());
    fd.append('barcode', form.barcode.trim());
    fd.append('category', form.category);
    fd.append('stock', form.trackStock ? '1' : 'on');
    fd.append('img', form.img);
    setBusy(true);
    try {
      await api.saveProduct(fd);
      setForm(emptyProduct);
      await onChanged();
      setCatalogModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save product');
    } finally {
      setBusy(false);
    }
  };

  const saveStockMovement = async () => {
    const linkedOpeningCost = Boolean(openingCostOrder && movementForm.type === 'opening' && movementLocationId === openingCostOrder.location_id && openingCostOrder.lines.some((line) => line.product_id === Number(movementForm.productId) && line.received_quantity < line.ordered_quantity));
    if (movementForm.type === 'opening' && selectedLocationProduct?.quantity) {
      if (!confirm(`Set the count for this location to ${movementForm.quantity} units?`)) return;
    }
    setError(null);
    setBusy(true);
    try {
      await api.recordInventoryMovement({
        product_id: Number(movementForm.productId),
        location_id: movementLocationId,
        type: movementForm.type,
        quantity: Number(movementForm.quantity),
        reason: movementForm.type === 'remove'
          ? `${removalReasonLabel(movementForm.removalReason)}: ${movementForm.reason.trim()}`
          : movementForm.reason.trim(),
        ...(movementForm.type === 'opening' && movementForm.unitCost !== '' ? { unit_cost: Number(movementForm.unitCost) } : {}),
      });
      setMovementForm({ ...movementForm, quantity: '', reason: '', unitCost: '' });
      await Promise.all([onChanged(), api.getInventoryMovements().then(setMovements)]);
      setCatalogModal(null);
      setOpeningCostOrder(null);
      if (linkedOpeningCost) {
        setPurchasingTab('receiving');
        setTab('purchasing');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update stock');
    } finally {
      setBusy(false);
    }
  };

  const editProduct = (p: Product) => {
    setBrandWarning(null);
    setForm({
      id: String(p.id),
      name: p.name,
      brand: p.brand || '',
      price: String(p.price),
      priceWithVat: (Math.round((Number(p.price) * taxFactor + Number.EPSILON) * 100) / 100).toFixed(2),
      reorderLevel: String(p.reorder_level || 0),
      sku: p.sku || '',
      barcode: p.barcode || '',
      category: p.category,
      trackStock: !!p.stock,
      img: p.img || '',
    });
    setTab('products');
    setCatalogModal('product');
  };

  const removeProduct = async (id: number) => {
    if (!confirm('Permanently delete this product? Products with stock or any inventory or transaction history must be archived.')) return;
    setError(null);
    try {
      await api.deleteProduct(id);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete product');
    }
  };

  const setProductArchived = async (product: Product) => {
    setError(null);
    try {
      await api.archiveProduct(product.id, !product.archived);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update product status');
    }
  };

  const toggleSelect = (id: number) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const visible = list.filter(
    (p) =>
      !filter ||
      `${p.name} ${p.brand || ''} ${p.category || ''} ${p.sku || ''} ${p.barcode || ''} ${p.id}`.toLowerCase().includes(filter.toLowerCase())
  );

  const allVisibleSelected =
    visible.length > 0 && visible.every((p) => selected.includes(p.id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visibleIds = new Set(visible.map((p) => p.id));
      setSelected((prev) => prev.filter((id) => !visibleIds.has(id)));
    } else {
      setSelected((prev) => Array.from(new Set([...prev, ...visible.map((p) => p.id)])));
    }
  };

  const pendingPurchaseOrders = purchaseOrders.filter((order) => order.status !== 'received');
  const purchasingMeta = {
    orders: { title: 'Purchase orders', description: 'Create orders and review supplier order history.', action: 'Create purchase order', modal: 'order' as const },
    receiving: { title: 'Receive stock', description: 'Receive open purchase orders or record an unplanned delivery.', action: 'Direct receipt', modal: 'direct-receipt' as const },
    suppliers: { title: 'Suppliers', description: 'Manage supplier records used for orders and receipts.', action: 'Add supplier', modal: 'supplier' as const },
    transfers: { title: 'Location transfers', description: 'Review linked stock transfers between locations.', action: 'New transfer', modal: 'transfer' as const },
    locations: { title: 'Locations', description: 'Manage stores, branches, and stockrooms.', action: 'Add location', modal: 'location' as const },
  }[purchasingTab];
  const openPurchasingModal = (name: typeof purchasingMeta.modal) => {
    setError(null);
    setPurchasingModal(name);
  };
  const purchasingModalError = error ? <div className="error" role="alert">{error}</div> : null;
  const catalogModalError = error ? <div className="error" role="alert">{error}</div> : null;

  const bulkDelete = async () => {
    if (!selected.length) return;
    if (!confirm(`Remove ${selected.length} selected product(s)? Products with stock or any inventory or transaction history will be archived so their records stay intact.`)) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.deleteProducts(selected);
      setSelected([]);
      await onChanged();
      if (result.archived > 0) {
        alert(`${result.deleted} product(s) deleted. ${result.archived} product(s) with history archived.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk delete failed');
    } finally {
      setBusy(false);
    }
  };

  const saveCategory = async () => {
    if (!catName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (editCatId) {
        await api.updateCategory({ id: editCatId, name: catName.trim() });
      } else {
        await api.saveCategory({ name: catName.trim() });
      }
      setCatName('');
      setEditCatId(null);
      await onChanged();
      setCatalogModal(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save category');
    } finally {
      setBusy(false);
    }
  };

  const removeCategory = async (id: number) => {
    if (!confirm('Delete this category?')) return;
    try {
      await api.deleteCategory(id);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete category');
    }
  };

  return (
    <div>
      <div className="chips" style={{ paddingLeft: 0, border: 0, marginBottom: '1rem' }}>
        {canProducts && (
          <button
            type="button"
            className={`chip ${tab === 'products' ? 'active' : ''}`}
            onClick={() => { setTab('products'); setPurchasingModal(null); setCatalogModal(null); setOpeningCostOrder(null); }}
          >
            Products
          </button>
        )}
        {canCategories && (
          <button
            type="button"
            className={`chip ${tab === 'categories' ? 'active' : ''}`}
            onClick={() => { setTab('categories'); setPurchasingModal(null); setCatalogModal(null); setOpeningCostOrder(null); }}
          >
            Categories
          </button>
        )}
        {canProducts && (
          <button
            type="button"
            className={`chip ${tab === 'inventory' ? 'active' : ''}`}
            onClick={() => { setTab('inventory'); setPurchasingModal(null); setCatalogModal(null); setOpeningCostOrder(null); }}
          >
            Stock adjustments
          </button>
        )}
        {canProducts && (
          <button type="button" className={`chip ${tab === 'purchasing' ? 'active' : ''}`} onClick={() => { setTab('purchasing'); setCatalogModal(null); setOpeningCostOrder(null); }}>
            Purchasing
          </button>
        )}
      </div>

      {tab !== 'purchasing' && (
        <div className="purchasing-view-header catalog-view-header">
          <div>
            <h2>{tab === 'products' ? 'Products' : tab === 'categories' ? 'Categories' : 'Stock adjustments'}</h2>
            <p className="muted">{tab === 'products' ? 'Manage products, pricing, stock tracking, and item history.' : tab === 'categories' ? 'Organize products into easy-to-browse groups.' : 'Review inventory history and record counts, pull-outs, or opening stock.'}</p>
          </div>
          <div className="purchasing-view-actions">
            {tab === 'products' && selected.length > 0 && <button type="button" className="btn btn-danger" disabled={busy} onClick={bulkDelete}>Remove selected ({selected.length})</button>}
            {tab === 'products' && <button type="button" className="btn btn-primary" onClick={() => { setForm(emptyProduct); setBrandWarning(null); setError(null); setCatalogModal('product'); }}>+ Add product</button>}
            {tab === 'categories' && <button type="button" className="btn btn-primary" onClick={() => { setEditCatId(null); setCatName(''); setError(null); setCatalogModal('category'); }}>+ Add category</button>}
            {tab === 'inventory' && <button type="button" className="btn btn-primary" onClick={() => { setMovementForm({ productId: '', type: 'adjust', quantity: '', reason: '', removalReason: '', unitCost: '' }); setProductSearch(''); setShowProductOptions(false); setError(null); setCatalogModal('stock'); }}>+ Record stock change</button>}
          </div>
        </div>
      )}

      {error && !purchasingModal && !catalogModal && <div className="error" role="alert">
        <span>{error}</span>
        {openingCostOrder && <button type="button" className="btn" disabled={busy} onClick={() => openPurchaseOpeningCost(openingCostOrder)}>Set opening cost</button>}
      </div>}

      {tab === 'products' && canProducts && (
        <div className="catalog-content">
          <Modal title={form.id ? 'Edit product' : 'Add product'} open={catalogModal === 'product'} onClose={() => { setCatalogModal(null); setForm(emptyProduct); setBrandWarning(null); setError(null); }} wide>
            {catalogModalError}
            <div className="field">
              <label>Name</label>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Brand <span className="muted">(optional)</span></label>
              <SearchableSelect
                value={form.brand}
                options={brandOptions}
                onChange={(brand) => { setForm({ ...form, brand }); setBrandWarning(null); }}
                placeholder="Search brands or leave blank"
                ariaLabel="Search product brands"
                emptyMessage="No matching brands."
                disabled={brandBusy}
                onCreateOption={(name) => void saveBrand(name)}
                createOptionLabel={(name) => `Add brand “${name}”`}
              />
              {brandWarning && <div className="notice" role="alert" style={{ marginTop: '0.5rem' }}>
                <strong>Similar brand names found.</strong> Check whether one already exists before adding “{brandWarning.name}”.
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                  {brandWarning.similar.map((brand) => <button key={brand.id} type="button" className="btn" onClick={() => { setForm((current) => ({ ...current, brand: brand.name })); setBrandWarning(null); }}>{brand.name} ({brand.score}% similar)</button>)}
                  <button type="button" className="btn" disabled={brandBusy} onClick={() => void saveBrand(brandWarning.name, true)}>{brandBusy ? 'Adding…' : 'Add anyway'}</button>
                </div>
              </div>}
            </div>
            <div className="price-entry-grid">
              <div className="field">
                <label>Price before {taxLabel}</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={form.price}
                  onChange={(event) => updateProductPrice(event.target.value, false)}
                />
              </div>
              <div className="field">
                <label>Price incl. {taxLabel} {taxRate > 0 ? `(${taxRate}%)` : '(tax disabled)'}</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={form.priceWithVat}
                  onChange={(event) => updateProductPrice(event.target.value, true)}
                />
              </div>
            </div>
            <small className="muted price-entry-help">Edit either amount. The other updates automatically; the till uses the pre-tax price and adds tax when configured.</small>
            <div className="field">
              <label>Reorder alert when stock is at or below</label>
              <input type="number" min={0} step={1} value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} />
              <small className="muted">Set to 0 to disable the low-stock alert.</small>
            </div>
            <div className="field">
              <label>SKU</label>
              <input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder={form.id ? 'Internal product code' : 'Generated automatically if left blank'} />
              {!form.id && <small className="muted">Leave blank to generate a unique SKU when you save.</small>}
            </div>
            <div className="field">
              <label>Barcode</label>
              <input value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} placeholder="Scan or type barcode" />
            </div>
            <div className="field">
              <label>Category</label>
              <SearchableSelect value={form.category} options={categoryOptions} onChange={(category) => setForm({ ...form, category })} placeholder="Search categories or leave blank" ariaLabel="Search product categories" emptyMessage="No categories found" />
            </div>
            <label
              style={{
                display: 'flex',
                gap: '0.5rem',
                alignItems: 'center',
                marginBottom: '0.75rem',
              }}
            >
              <input
                type="checkbox"
                checked={form.trackStock}
                onChange={(e) => setForm({ ...form, trackStock: e.target.checked })}
              />
              Track inventory
            </label>
            <p className="muted">New products start with zero stock. Add opening stock and its unit cost under Stock movements.</p>
            <PhotoPicker
              value={form.img}
              onChange={(img) => setForm({ ...form, img })}
              suggestedQuery={form.name || form.category}
            />
            <div className="catalog-modal-submit"><button type="button" className="btn btn-primary" disabled={busy || brandBusy} onClick={saveProduct}>{busy ? 'Saving…' : `${form.id ? 'Update' : 'Add'} product`}</button></div>
          </Modal>

          <div className="panel catalog-table-panel" style={{ padding: '1rem' }}>
            <div className="field">
              <label>Search catalog</label>
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Name, brand, SKU, barcode, category, or ID"
              />
            </div>
            <div className="table-scroll"><table className="table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}>
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      title="Select all visible"
                      aria-label="Select all visible"
                    />
                  </th>
                  <th />
                  <th>ID</th>
                  <th>Name</th>
                  <th>Brand</th>
                  <th>SKU / Barcode</th>
                  <th>Price before tax</th>
                  <th>Average cost</th>
                  <th>Unit profit</th>
                  <th>Stock</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selected.includes(p.id)}
                        onChange={() => toggleSelect(p.id)}
                        aria-label={`Select ${p.name}`}
                      />
                    </td>
                    <td>
                      {p.img ? (
                        <img
                          src={`${uploads}/${p.img}`}
                          alt=""
                          style={{
                            width: 40,
                            height: 40,
                            objectFit: 'cover',
                            borderRadius: 6,
                            border: '1px solid var(--line)',
                          }}
                        />
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>{p.id}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span>{p.name}</span>
                        {p.archived && <span className="muted" style={{ fontSize: '0.75rem', border: '1px solid var(--line)', borderRadius: 999, padding: '0.1rem 0.4rem' }}>Archived</span>}
                      </div>
                      <div className="muted" style={{ fontSize: '0.8rem', marginTop: '0.15rem' }}>
                        {p.category || 'Uncategorized'}
                      </div>
                    </td>
                    <td>{p.brand || '—'}</td>
                    <td>{p.sku || p.barcode ? <>{p.sku || '—'}<div className="muted">{p.barcode || ''}</div></> : '—'}</td>
                    <td>
                      {symbol}
                      {Number(p.price).toFixed(2)}
                    </td>
                    <td>{p.cost_initialized ? `${symbol}${Number(p.cost_price || 0).toFixed(2)}` : <span className="muted">Not valued</span>}</td>
                    <td>{p.cost_initialized ? `${symbol}${(Number(p.price) - Number(p.cost_price || 0)).toFixed(2)}` : '—'}</td>
                    <td>{p.stock ? p.quantity : '—'}</td>
                    <td>
                      <button type="button" className="btn" onClick={() => editProduct(p)}>
                        Edit
                      </button>{' '}
                      {p.can_delete === false || p.has_history || p.has_sales || Number(p.quantity) > 0 ? (
                        <button type="button" className="btn" onClick={() => setProductArchived(p)}>
                          {p.archived ? 'Restore' : 'Archive'}
                        </button>
                      ) : (
                        <button type="button" className="btn btn-danger" onClick={() => removeProduct(p.id)}>
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            {!visible.length && <div className="empty">{filter ? 'No products match this search.' : 'No products yet. Add your first product.'}</div>}
          </div>
        </div>
      )}

      {tab === 'categories' && canCategories && (
        <div className="catalog-content">
          <Modal title={editCatId ? 'Edit category' : 'Add category'} open={catalogModal === 'category'} onClose={() => { setCatalogModal(null); setCatName(''); setEditCatId(null); setError(null); }}>
            {catalogModalError}
            <div className="field">
              <label>Name</label>
              <input value={catName} onChange={(e) => setCatName(e.target.value)} />
            </div>
            <div className="catalog-modal-submit"><button type="button" className="btn btn-primary" disabled={busy || !catName.trim()} onClick={saveCategory}>{busy ? 'Saving…' : `${editCatId ? 'Update' : 'Add'} category`}</button></div>
          </Modal>
          <div className="panel catalog-table-panel" style={{ padding: '1rem' }}>
            <div className="field catalog-table-search"><label>Search categories</label><input value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} placeholder="Category name" /></div>
            <div className="table-scroll"><table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {cats.filter((category) => category.name.toLowerCase().includes(categoryFilter.toLowerCase())).map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setEditCatId(c.id);
                          setCatName(c.name);
                          setError(null);
                          setCatalogModal('category');
                        }}
                      >
                        Edit
                      </button>{' '}
                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={() => removeCategory(c.id)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>
        </div>
      )}

      {tab === 'inventory' && canProducts && (
        <div className="catalog-content">
          <Modal title="Record stock change" open={catalogModal === 'stock'} onClose={() => { setCatalogModal(null); setShowProductOptions(false); setOpeningCostOrder(null); setError(null); }} wide footer={<><button type="button" className="btn" onClick={() => { setCatalogModal(null); setShowProductOptions(false); setOpeningCostOrder(null); }}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || !movementForm.productId || !movementForm.quantity || !movementForm.reason.trim() || (movementForm.type === 'remove' && !movementForm.removalReason) || (movementForm.type === 'opening' && movementForm.unitCost === '')} onClick={saveStockMovement}>{busy ? 'Saving…' : 'Save stock change'}</button></>}>
            {catalogModalError}
            {openingCostOrder && <div className="notice">Set the opening unit cost for stock already on hand to continue receiving {openingCostOrder.reference}. The current count at this order’s location is prefilled.</div>}
            <p className="muted">Supplier deliveries are received under Purchasing. Use this panel for opening counts, count corrections, and documented pull-outs.</p>
            <div className="field"><label>Location</label><SearchableSelect value={String(movementLocationId)} options={locationOptions} onChange={(value) => setMovementLocationId(Number(value))} placeholder="Search locations" ariaLabel="Select stock adjustment location" emptyMessage="No locations found" /></div>
            <div className="field">
              <label>Product</label>
              <div className="search-select">
                <input
                  className="search-select-input"
                  role="combobox"
                  aria-label="Search tracked products"
                  aria-expanded={showProductOptions}
                  aria-controls="stock-product-listbox"
                  aria-autocomplete="list"
                  value={productSearch}
                  placeholder="Search by name, SKU, barcode, or ID"
                  onFocus={() => setShowProductOptions(true)}
                  onBlur={() => window.setTimeout(() => setShowProductOptions(false), 120)}
                  onChange={(e) => {
                    setProductSearch(e.target.value);
                    setMovementForm({ ...movementForm, productId: '' });
                    setHighlightedProduct(-1);
                    setShowProductOptions(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setShowProductOptions(true);
                      setHighlightedProduct((current) => Math.min(current + 1, matchingMovementProducts.length - 1));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setHighlightedProduct((current) => Math.max(current - 1, 0));
                    } else if (e.key === 'Enter' && showProductOptions && matchingMovementProducts.length) {
                      e.preventDefault();
                      const index = Math.max(0, Math.min(highlightedProduct, matchingMovementProducts.length - 1));
                      chooseMovementProduct(matchingMovementProducts[index]);
                    } else if (e.key === 'Escape') {
                      setShowProductOptions(false);
                    }
                  }}
                />
                {showProductOptions && (
                  <div className="search-select-options" id="stock-product-listbox" role="listbox">
                    {matchingMovementProducts.length ? matchingMovementProducts.map((product, index) => (
                      <button
                        type="button"
                        role="option"
                        aria-selected={product.id === Number(movementForm.productId)}
                        className={`search-select-option ${index === highlightedProduct ? 'active' : ''}`}
                        key={product.id}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => chooseMovementProduct(product)}
                      >
                        <span><strong>{product.name}</strong><span className="muted"> · {product.sku ? `SKU ${product.sku}` : product.barcode ? `Barcode ${product.barcode}` : `ID ${product.id}`}</span></span>
                        <span className="muted">{product.quantity} on hand</span>
                      </button>
                    )) : <div className="search-select-empty">No matching tracked products</div>}
                  </div>
                )}
              </div>
              {selectedMovementProduct && <span className="muted" style={{ fontSize: '0.82rem', marginTop: '0.25rem' }}>
                Current average cost: {selectedMovementProduct.cost_initialized ? `${symbol}${Number(selectedMovementProduct.cost_price).toFixed(2)}` : 'not valued'}
              </span>}
            </div>
            <div className="field">
              <label>Action</label>
              <select value={movementForm.type} onChange={(e) => setMovementForm({ ...movementForm, type: e.target.value as 'adjust' | 'remove' | 'opening', quantity: '', unitCost: '' })}>
                <option value="opening">Set opening stock and cost</option>
                <option value="adjust">Set counted quantity</option>
                <option value="remove">Pull out / remove stock</option>
              </select>
            </div>
            <div className="field">
              <label>{movementForm.type === 'remove' ? 'Quantity removed' : movementForm.type === 'opening' ? 'Opening quantity on hand' : 'Counted quantity'}</label>
              <input type="number" min={movementForm.type === 'adjust' || movementForm.type === 'opening' ? 0 : 1} step="1" value={movementForm.quantity} onChange={(e) => setMovementForm({ ...movementForm, quantity: e.target.value })} />
            </div>
            {movementForm.type === 'opening' && <div className="field">
              <label>Opening unit cost per item</label>
              <input type="number" min={0} step="0.01" value={movementForm.unitCost} onChange={(e) => setMovementForm({ ...movementForm, unitCost: e.target.value })} placeholder={movementForm.type === 'opening' ? 'Cost of each item already on hand' : 'Cost on this receipt'} />
            </div>}
            {movementForm.type === 'opening' && <div className="notice">Opening stock sets the current counted quantity and establishes its average cost in one audited movement.</div>}
            {selectedMovementProduct?.stock && (selectedLocationProduct?.total_quantity ?? selectedMovementProduct.quantity) > 0 && !selectedMovementProduct.cost_initialized && <div className="notice">Existing stock has no cost yet. Set an opening unit cost before recording another stock movement.</div>}
            {movementForm.type === 'remove' && <div className="field">
              <label>Pull-out type</label>
              <select value={movementForm.removalReason} onChange={(e) => setMovementForm({ ...movementForm, removalReason: e.target.value })}>
                <option value="">Choose a pull-out type</option>
                <option value="supplier-return">Return to supplier</option>
                <option value="damage-expiry">Damaged / expired write-off</option>
                <option value="internal-use">Internal use / donation</option>
                <option value="other-pull-out">Other pull-out</option>
              </select>
            </div>}
            {movementForm.type === 'remove' && <div className="notice">
              Pull-outs reduce the selected location’s on-hand quantity and inventory value at average cost. Use the linked transfer form under Purchasing to move stock between locations.
            </div>}
            <div className="field">
              <label>{movementForm.type === 'remove' ? 'Reference / details' : 'Reason'}</label>
              <input value={movementForm.reason} onChange={(e) => setMovementForm({ ...movementForm, reason: e.target.value })} placeholder={movementForm.type === 'remove' ? 'Supplier, destination, or other details' : 'Supplier, count, damage, expiry, etc.'} />
            </div>
          </Modal>
          <div className="panel catalog-table-panel" style={{ padding: '1rem', overflow: 'auto' }}>
            <h3 style={{ marginTop: 0 }}>Recent stock history</h3>
            <div className="field">
              <label>Filter history</label>
              <input value={movementFilter} onChange={(e) => setMovementFilter(e.target.value)} placeholder="Product, action, reason, or staff" />
            </div>
            <table className="table">
              <thead><tr><th>Date</th><th>Location</th><th>Action</th><th>Product</th><th>Change</th><th>On hand</th><th>Unit cost</th><th>Value change</th><th>Reason</th><th>By</th></tr></thead>
              <tbody>
                {movements.filter((m) => !movementFilter || `${m.location_name} ${m.product_name} ${m.reason} ${m.reference_type} ${m.user_name}`.toLowerCase().includes(movementFilter.toLowerCase())).map((m) => (
                  <tr key={m.id}>
                    <td>{new Date(m.date).toLocaleString()}</td>
                    <td>{m.location_name || 'Main Store'}</td>
                    <td>{movementLabel(m.reference_type)}</td>
                    <td>{m.product_name}</td>
                    <td>{m.change_qty > 0 ? '+' : ''}{m.change_qty}</td>
                    <td>{m.quantity_after}</td>
                    <td>{symbol}{Number(m.unit_cost || 0).toFixed(2)}</td>
                    <td>{symbol}{Number(m.value_change || 0).toFixed(2)}</td>
                    <td>{m.reason}</td>
                    <td>{m.user_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!movements.length && <div className="empty">No stock changes recorded yet</div>}
          </div>
        </div>
      )}

      {tab === 'purchasing' && canProducts && (
        <div>
          <div className="purchasing-subnav" role="tablist" aria-label="Purchasing sections">
            {([
              ['orders', 'Purchase orders'], ['receiving', 'Receive stock'], ['suppliers', 'Suppliers'], ['transfers', 'Transfers'], ['locations', 'Locations'],
            ] as const).map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={purchasingTab === key} className={`chip ${purchasingTab === key ? 'active' : ''}`} onClick={() => { setPurchasingTab(key); setPurchasingModal(null); setError(null); }}>{label}</button>)}
          </div>

          <div className="purchasing-view-header">
            <div><h2>{purchasingMeta.title}</h2><p className="muted">{purchasingMeta.description}</p></div>
            <div className="purchasing-view-actions">
              {purchasingTab === 'receiving' && pendingPurchaseOrders.length > 0 && <span className="purchasing-pending-count">{pendingPurchaseOrders.length} order{pendingPurchaseOrders.length === 1 ? '' : 's'} to receive</span>}
              <button type="button" className="btn btn-primary" onClick={() => openPurchasingModal(purchasingMeta.modal)}>+ {purchasingMeta.action}</button>
            </div>
          </div>

          <div className="panel purchasing-table-panel">
            {purchasingTab === 'orders' && <div className="table-scroll"><table className="table"><thead><tr><th>PO</th><th>Supplier</th><th>Location</th><th>Created</th><th>Items</th><th>Status</th><th>Last received</th></tr></thead>
              <tbody>{purchaseOrders.map((order) => <tr key={order.id}><td><strong>{order.reference}</strong></td><td>{order.supplier_name}</td><td>{locations.find((location) => location.id === order.location_id)?.name || 'Main Store'}</td><td>{new Date(order.created_at).toLocaleDateString()}</td><td>{order.lines.map((line) => `${line.product_name} ${line.received_quantity}/${line.ordered_quantity}`).join(' · ')}</td><td><span className={`status-pill status-${order.status}`}>{order.status}</span></td><td>{order.receipts[0] ? new Date(order.receipts[0].received_at).toLocaleDateString() : '—'}</td></tr>)}</tbody>
            </table>{!purchaseOrders.length && <div className="empty">No purchase orders yet. Create one to plan a supplier delivery.</div>}</div>}

            {purchasingTab === 'receiving' && <div className="table-scroll"><table className="table"><thead><tr><th>Purchase order</th><th>Supplier</th><th>Location</th><th>Items outstanding</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>{pendingPurchaseOrders.map((order) => {
                const outstanding = order.lines.reduce((sum, line) => sum + Math.max(0, Number(line.ordered_quantity) - Number(line.received_quantity)), 0);
                return <tr key={order.id}><td><strong>{order.reference}</strong></td><td>{order.supplier_name}</td><td>{locations.find((location) => location.id === order.location_id)?.name || 'Main Store'}</td><td>{order.lines.filter((line) => line.received_quantity < line.ordered_quantity).map((line) => `${line.product_name} · ${line.ordered_quantity - line.received_quantity} left`).join(', ')}</td><td><span className={`status-pill status-${order.status}`}>{order.status}</span></td><td><button type="button" className="btn" disabled={busy || !outstanding} onClick={() => receivePurchaseOrder(order)}>Receive remaining</button></td></tr>;
              })}</tbody>
            </table>{!pendingPurchaseOrders.length && <div className="empty">Nothing is waiting to be received. Use Direct receipt for an unplanned delivery.</div>}</div>}

            {purchasingTab === 'suppliers' && <div className="table-scroll"><table className="table"><thead><tr><th>Supplier</th><th>Contact</th><th>Phone</th><th>Email</th><th>Status</th></tr></thead>
              <tbody>{suppliers.map((supplier) => <tr key={supplier.id}><td><strong>{supplier.name}</strong></td><td>{supplier.contact || '—'}</td><td>{supplier.phone || '—'}</td><td>{supplier.email || '—'}</td><td>Active</td></tr>)}</tbody>
            </table>{!suppliers.length && <div className="empty">No suppliers yet. Add a supplier to create purchase orders or receipts.</div>}</div>}

            {purchasingTab === 'locations' && <div className="table-scroll"><table className="table"><thead><tr><th>Location</th><th>Type</th><th>Status</th></tr></thead>
              <tbody>{locations.map((location) => <tr key={location.id}><td><strong>{location.name}</strong></td><td>Inventory location</td><td>Active</td></tr>)}</tbody>
            </table>{!locations.length && <div className="empty">No locations yet. Add a store, branch, or stockroom.</div>}</div>}

            {purchasingTab === 'transfers' && <div className="table-scroll"><table className="table"><thead><tr><th>Transfer</th><th>Date</th><th>From</th><th>To</th><th>Items</th><th>Reason</th><th>By</th></tr></thead>
              <tbody>{transfers.map((transfer) => <tr key={transfer.id}><td><strong>{transfer.reference}</strong></td><td>{new Date(transfer.created_at).toLocaleString()}</td><td>{transfer.source_name}</td><td>{transfer.destination_name}</td><td>{transfer.lines.map((line) => `${line.product_name} × ${line.quantity}`).join(', ')}</td><td>{transfer.reason}</td><td>{transfer.created_by}</td></tr>)}</tbody>
            </table>{!transfers.length && <div className="empty">No transfers yet. Create a transfer to move stock between locations.</div>}</div>}
          </div>

          <Modal title="Create purchase order" open={tab === 'purchasing' && purchasingModal === 'order'} onClose={() => setPurchasingModal(null)} wide footer={<><button type="button" className="btn" onClick={() => setPurchasingModal(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || !poSupplierId || !poLines.length} onClick={createPurchaseOrder}>{busy ? 'Saving…' : 'Create purchase order'}</button></>}>
            {purchasingModalError}
            {!suppliers.length && <div className="notice">Add a supplier before creating an order.</div>}
            <div className="field"><label>Supplier</label><SearchableSelect value={poSupplierId} options={supplierOptions} onChange={setPoSupplierId} placeholder="Search suppliers" ariaLabel="Search suppliers" emptyMessage="No suppliers found" /></div>
            <div className="field"><label>Receiving location</label><SearchableSelect value={String(poLocationId)} options={locationOptions} onChange={(value) => setPoLocationId(Number(value))} placeholder="Search locations" ariaLabel="Search receiving locations" emptyMessage="No locations found" /></div>
            <div className="field"><label>Tracked product</label><SearchableSelect value={poProductId} options={productOptions} onChange={setPoProductId} placeholder="Search by name, SKU, barcode, or ID" ariaLabel="Search tracked products" emptyMessage="No tracked products found" /></div>
            <div className="purchasing-inline-fields"><div className="field"><label>Order quantity</label><input type="number" min={1} step={1} value={poQuantity} onChange={(e) => setPoQuantity(e.target.value)} /></div><div className="field"><label>Unit cost</label><input type="number" min={0} step="0.01" value={poUnitCost} onChange={(e) => setPoUnitCost(e.target.value)} /></div></div>
            <button type="button" className="btn" disabled={!poProductId || poUnitCost === ''} onClick={addPurchaseOrderLine}>Add line</button>
            {!!poLines.length && <div className="purchasing-modal-lines">{poLines.map((line, index) => <div key={`${line.product_id}-${index}`}><span>{line.name} · {line.quantity} @ {symbol}{line.unit_cost.toFixed(2)}</span><button type="button" className="btn btn-ghost" onClick={() => setPoLines(poLines.filter((_, lineIndex) => lineIndex !== index))}>Remove</button></div>)}</div>}
          </Modal>

          <Modal title="Receive direct delivery" open={tab === 'purchasing' && purchasingModal === 'direct-receipt'} onClose={() => setPurchasingModal(null)} footer={<><button type="button" className="btn" onClick={() => setPurchasingModal(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || !suppliers.length} onClick={receiveWithoutOrder}>{busy ? 'Receiving…' : 'Receive delivery'}</button></>}>
            {purchasingModalError}
            <p className="muted">Use for an unplanned delivery that has no purchase order.</p>
            {!suppliers.length && <div className="notice">Add a supplier first from the Suppliers tab.</div>}
            <div className="field"><label>Supplier</label><SearchableSelect value={directReceipt.supplierId} options={supplierOptions} onChange={(supplierId) => setDirectReceipt({ ...directReceipt, supplierId })} placeholder="Search suppliers" ariaLabel="Search suppliers" emptyMessage="No suppliers found" /></div>
            <div className="field"><label>Receiving location</label><SearchableSelect value={String(directReceiptLocationId)} options={locationOptions} onChange={(value) => setDirectReceiptLocationId(Number(value))} placeholder="Search locations" ariaLabel="Search receiving locations" emptyMessage="No locations found" /></div>
            <div className="field"><label>Tracked product</label><SearchableSelect value={directReceipt.productId} options={productOptions} onChange={(productId) => setDirectReceipt({ ...directReceipt, productId })} placeholder="Search by name, SKU, barcode, or ID" ariaLabel="Search tracked products" emptyMessage="No tracked products found" /></div>
            <div className="purchasing-inline-fields"><div className="field"><label>Quantity received</label><input type="number" min={1} step={1} value={directReceipt.quantity} onChange={(e) => setDirectReceipt({ ...directReceipt, quantity: e.target.value })} /></div><div className="field"><label>Unit cost</label><input type="number" min={0} step="0.01" value={directReceipt.unitCost} onChange={(e) => setDirectReceipt({ ...directReceipt, unitCost: e.target.value })} /></div></div>
            <div className="field"><label>Delivery / invoice reference</label><input value={directReceipt.reference} onChange={(e) => setDirectReceipt({ ...directReceipt, reference: e.target.value })} placeholder="Invoice number or delivery note" /></div>
          </Modal>

          <Modal title="Add supplier" open={tab === 'purchasing' && purchasingModal === 'supplier'} onClose={() => setPurchasingModal(null)} footer={<><button type="button" className="btn" onClick={() => setPurchasingModal(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || !supplierName.trim()} onClick={saveSupplier}>{busy ? 'Saving…' : 'Add supplier'}</button></>}>
            {purchasingModalError}
            <div className="field"><label>Supplier name</label><input autoFocus value={supplierName} onChange={(e) => setSupplierName(e.target.value)} placeholder="Supplier or distributor" /></div>
            <div className="field"><label>Contact person (optional)</label><input value={supplierContact} onChange={(e) => setSupplierContact(e.target.value)} /></div>
            <div className="purchasing-inline-fields"><div className="field"><label>Phone (optional)</label><input value={supplierPhone} onChange={(e) => setSupplierPhone(e.target.value)} /></div><div className="field"><label>Email (optional)</label><input type="email" value={supplierEmail} onChange={(e) => setSupplierEmail(e.target.value)} /></div></div>
          </Modal>

          <Modal title="Add location" open={tab === 'purchasing' && purchasingModal === 'location'} onClose={() => setPurchasingModal(null)} footer={<><button type="button" className="btn" onClick={() => setPurchasingModal(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || !newLocationName.trim()} onClick={saveLocation}>{busy ? 'Saving…' : 'Add location'}</button></>}>
            {purchasingModalError}
            <div className="field"><label>Location name</label><input autoFocus value={newLocationName} onChange={(e) => setNewLocationName(e.target.value)} placeholder="Branch or stockroom" /></div>
          </Modal>

          <Modal title="New stock transfer" open={tab === 'purchasing' && purchasingModal === 'transfer'} onClose={() => setPurchasingModal(null)} wide footer={<><button type="button" className="btn" onClick={() => setPurchasingModal(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy || locations.length < 2 || transferForm.source === transferForm.destination || !transferForm.productId || !transferForm.reason.trim()} onClick={saveTransfer}>{busy ? 'Transferring…' : 'Record transfer'}</button></>}>
            {purchasingModalError}
            <div className="purchasing-inline-fields"><div className="field"><label>From</label><SearchableSelect value={String(transferForm.source)} options={locationOptions} onChange={(value) => setTransferForm({ ...transferForm, source: Number(value) })} placeholder="Search locations" ariaLabel="Search source locations" emptyMessage="No locations found" /></div><div className="field"><label>To</label><SearchableSelect value={String(transferForm.destination)} options={locationOptions} onChange={(value) => setTransferForm({ ...transferForm, destination: Number(value) })} placeholder="Search locations" ariaLabel="Search destination locations" emptyMessage="No locations found" /></div></div>
            <div className="field"><label>Tracked product</label><SearchableSelect value={transferForm.productId} options={productOptions} onChange={(productId) => setTransferForm({ ...transferForm, productId })} placeholder="Search by name, SKU, barcode, or ID" ariaLabel="Search tracked products" emptyMessage="No tracked products found" /></div>
            <div className="purchasing-inline-fields"><div className="field"><label>Quantity</label><input type="number" min={1} step={1} value={transferForm.quantity} onChange={(e) => setTransferForm({ ...transferForm, quantity: e.target.value })} /></div><div className="field"><label>Reason</label><input value={transferForm.reason} onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })} placeholder="Replenish branch, stock balancing…" /></div></div>
          </Modal>
        </div>
      )}

    </div>
  );
}

function movementLabel(type: string) {
  const labels: Record<string, string> = { opening: 'Opening valuation', receive: 'Legacy receipt', 'direct-receipt': 'Supplier receipt', adjust: 'Count adjustment', remove: 'Pull-out', sale: 'Sale', return: 'Return', void: 'Voided sale', 'catalog-edit': 'Editor adjustment', 'purchase-receipt': 'PO receipt', 'transfer-in': 'Transfer in', 'transfer-out': 'Transfer out' };
  return labels[type] || type || 'Stock change';
}

function removalReasonLabel(type: string) {
  const labels: Record<string, string> = {
    'supplier-return': 'Return to supplier',
    'damage-expiry': 'Damaged / expired write-off',
    'internal-use': 'Internal use / donation',
    'transfer-out': 'Transfer to another location',
    'other-pull-out': 'Other pull-out',
  };
  return labels[type] || 'Other pull-out';
}

