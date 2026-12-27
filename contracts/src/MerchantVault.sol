// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title MerchantVault
/// @notice Escrow of one store, in test USDC on Arc Testnet. Rules: docs/decisions/ADR-006, section 4.
/// @dev Tokens leave this contract to two places only: the owner (free balance) and the fixed supplier of one order.
///      No proxy, no admin, no sweep, no generic call, no payable function. USDC sent here without `deposit` is not
///      credited and cannot be recovered.
contract MerchantVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum OrderState {
        None,
        Authorized,
        Funded,
        Confirmed,
        Shipped,
        Disputed,
        Settled,
        Refunded,
        PartiallySettled,
        Revoked
    }

    enum ProposalKind {
        None,
        Cancel,
        Settlement
    }

    struct Limits {
        uint128 maxOrder;
        uint128 maxDaily;
        uint128 maxPeriod;
        uint128 maxLocked;
    }

    struct Order {
        address supplier;
        uint64 policyVersion;
        OrderState state;
        uint128 amount;
        uint128 released;
        uint128 refunded;
        uint64 supplierVersion;
        uint64 disputedAt;
        uint64 authExpiry;
        uint64 confirmDeadline;
        uint64 shipDeadline;
        uint64 inspectionDeadline;
        bytes32 termsHash;
    }

    struct Proposal {
        address proposer;
        ProposalKind kind;
        uint64 nonce;
        uint64 expiry;
        uint128 supplierAmount;
    }

    struct Supplier {
        bool allowed;
        uint64 version;
    }

    struct Treasury {
        uint256 free;
        uint256 locked;
        uint256 spentToday;
        uint256 spentPeriod;
        uint256 day;
        uint256 period;
        uint256 balance;
    }

    uint256 public constant DAY = 1 days;
    /// @notice A fixed window counted from 1970-01-01 UTC, neither a calendar month nor a rolling one.
    uint256 public constant PERIOD = 30 days;
    uint256 public constant RESOLVER_PERIOD = 7 days;
    uint256 public constant MIN_STAGE = 1 hours;
    uint256 public constant MAX_ORDER_LIFE = 90 days;
    uint256 public constant MAX_PROPOSAL_LIFE = 30 days;

    IERC20 public immutable token;
    address public immutable owner;
    address public immutable resolver;
    // ceilings fixed at deployment: the owner can only set lower limits
    uint128 public immutable ceilingOrder;
    uint128 public immutable ceilingDaily;
    uint128 public immutable ceilingPeriod;
    uint128 public immutable ceilingLocked;

    address public executor;
    bool public frozen;
    uint64 public policyVersion;
    Limits private _limits;

    uint256 public freeBalance;
    uint256 public lockedBalance;
    uint256 private _day;
    uint256 private _spentDay;
    uint256 private _period;
    uint256 private _spentPeriod;

    mapping(address supplier => Supplier) public suppliers;
    mapping(bytes32 id => Order) private _orders;
    mapping(bytes32 id => Proposal) private _proposals;

    event Deposited(address indexed owner, uint256 amount);
    event Withdrawn(address indexed owner, uint256 amount);
    event PolicyUpdated(uint64 version, uint128 maxOrder, uint128 maxDaily, uint128 maxPeriod, uint128 maxLocked);
    event ExecutorChanged(address indexed previous, address indexed current, uint64 version);
    event SupplierUpdated(address indexed supplier, bool allowed, uint64 version);
    event FreezeChanged(bool frozen, uint64 version);
    event OrderAuthorized(
        bytes32 indexed id,
        address indexed supplier,
        uint128 amount,
        bytes32 termsHash,
        uint64 authExpiry,
        uint64 confirmDeadline,
        uint64 shipDeadline,
        uint64 inspectionDeadline
    );
    event OrderRevoked(bytes32 indexed id);
    event OrderFunded(bytes32 indexed id, address indexed supplier, uint128 amount);
    event OrderConfirmed(bytes32 indexed id);
    event OrderRejected(bytes32 indexed id);
    event OrderShipped(bytes32 indexed id, bytes32 proofHash);
    event OrderSettled(bytes32 indexed id, address indexed supplier, uint128 amount);
    event OrderRefunded(bytes32 indexed id, uint128 amount);
    event OrderPartiallySettled(bytes32 indexed id, address indexed supplier, uint128 released, uint128 refunded);
    event DisputeOpened(bytes32 indexed id, address indexed by, bytes32 evidenceHash);
    event DisputeResolved(bytes32 indexed id, uint128 supplierAmount, bytes32 decisionHash);
    event CancelProposed(bytes32 indexed id, address indexed by, uint64 nonce, uint64 expiry);
    event CancelAccepted(bytes32 indexed id, address indexed by, uint64 nonce);
    event SettlementProposed(bytes32 indexed id, uint64 nonce, uint128 supplierAmount, uint64 expiry);
    event SettlementAccepted(bytes32 indexed id, uint64 nonce, uint128 supplierAmount);

    error Unauthorized();
    error InvalidAddress();
    error InvalidAmount();
    error InvalidHash();
    error InvalidState();
    error InvalidDeadline();
    error InvalidPolicy();
    error DeadlinePassed();
    error DeadlineNotReached();
    error Frozen();
    error StaleAuthorization();
    error SupplierNotAllowed();
    error DuplicateOrder();
    error InsufficientAvailable();
    error OrderCapExceeded();
    error DailyCapExceeded();
    error PeriodCapExceeded();
    error LockedCapExceeded();
    error ProposalMismatch();
    error ProposalExpired();
    error AmountOutOfRange();
    error TransferMismatch();
    error Insolvent();

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    constructor(IERC20 token_, address owner_, address executor_, address resolver_, Limits memory ceilings) {
        if (address(token_) == address(0) || owner_ == address(0) || executor_ == address(0) || resolver_ == address(0))
        {
            revert InvalidAddress();
        }
        if (owner_ == executor_ || owner_ == resolver_ || executor_ == resolver_) revert InvalidAddress();
        if (
            _reserved(owner_, address(token_)) || _reserved(executor_, address(token_))
                || _reserved(resolver_, address(token_))
        ) {
            revert InvalidAddress();
        }
        if (!_ordered(ceilings)) revert InvalidPolicy();
        token = token_;
        owner = owner_;
        executor = executor_;
        resolver = resolver_;
        ceilingOrder = ceilings.maxOrder;
        ceilingDaily = ceilings.maxDaily;
        ceilingPeriod = ceilings.maxPeriod;
        ceilingLocked = ceilings.maxLocked;
    }

    // ---------------------------------------------------------------- owner: money

    function deposit(uint256 amount) external onlyOwner nonReentrant {
        if (amount == 0) revert InvalidAmount();
        uint256 before = token.balanceOf(address(this));
        freeBalance += amount;
        emit Deposited(msg.sender, amount);
        token.safeTransferFrom(msg.sender, address(this), amount);
        if (token.balanceOf(address(this)) != before + amount) revert TransferMismatch();
        _requireSolvent();
    }

    /// @notice Pays the owner only. Works while frozen; money locked for an order is out of reach.
    function withdrawFree(uint256 amount) external onlyOwner nonReentrant {
        if (amount == 0) revert InvalidAmount();
        if (amount > freeBalance) revert InsufficientAvailable();
        freeBalance -= amount;
        emit Withdrawn(owner, amount);
        _pay(owner, amount);
        _requireSolvent();
    }

    // ---------------------------------------------------------------- owner: policy

    /// @notice Older authorizations become stale. Counters of the running day and period are kept.
    function setPolicy(uint128 maxOrder, uint128 maxDaily, uint128 maxPeriod, uint128 maxLocked) external onlyOwner {
        Limits memory next = Limits(maxOrder, maxDaily, maxPeriod, maxLocked);
        if (!_ordered(next)) revert InvalidPolicy();
        if (
            maxOrder > ceilingOrder || maxDaily > ceilingDaily || maxPeriod > ceilingPeriod || maxLocked > ceilingLocked
        ) {
            revert InvalidPolicy();
        }
        _limits = next;
        emit PolicyUpdated(++policyVersion, maxOrder, maxDaily, maxPeriod, maxLocked);
    }

    function setExecutor(address next) external onlyOwner {
        if (
            next == address(0) || next == owner || next == resolver || next == executor
                || _reserved(next, address(token))
        ) {
            revert InvalidAddress();
        }
        // an address that was ever a supplier here cannot also fund orders
        if (suppliers[next].version != 0) revert InvalidAddress();
        address previous = executor;
        executor = next;
        emit ExecutorChanged(previous, next, ++policyVersion);
    }

    /// @notice Raises the supplier's version even when switched off and on again, so older authorizations become stale.
    function setSupplier(address supplier, bool allowed) external onlyOwner {
        if (
            supplier == address(0) || supplier == owner || supplier == resolver || supplier == executor
                || _reserved(supplier, address(token))
        ) revert InvalidAddress();
        Supplier storage s = suppliers[supplier];
        s.allowed = allowed;
        emit SupplierUpdated(supplier, allowed, ++s.version);
    }

    /// @notice Stops new authorizations and funding only. Every way out for money keeps working.
    function freezeNew() external onlyOwner {
        if (frozen) revert InvalidState();
        frozen = true;
        emit FreezeChanged(true, ++policyVersion);
    }

    function unfreezeNew() external onlyOwner {
        if (!frozen) revert InvalidState();
        frozen = false;
        emit FreezeChanged(false, ++policyVersion);
    }

    // ---------------------------------------------------------------- order: authorize, fund

    /// @notice T1. Moves and reserves no money. The terms never change afterwards.
    function authorizeOrder(
        bytes32 id,
        address supplier,
        uint128 amount,
        bytes32 termsHash,
        uint64 authExpiry,
        uint64 confirmDeadline,
        uint64 shipDeadline,
        uint64 inspectionDeadline
    ) external onlyOwner {
        if (frozen) revert Frozen();
        if (id == bytes32(0) || termsHash == bytes32(0)) revert InvalidHash();
        Order storage o = _orders[id];
        if (o.state != OrderState.None) revert DuplicateOrder();
        Supplier memory s = suppliers[supplier];
        if (!s.allowed) revert SupplierNotAllowed();
        if (amount == 0) revert InvalidAmount();
        if (amount > _limits.maxOrder) revert OrderCapExceeded();
        if (
            authExpiry <= block.timestamp || confirmDeadline < authExpiry
                || uint256(shipDeadline) < uint256(confirmDeadline) + MIN_STAGE
                || uint256(inspectionDeadline) < uint256(shipDeadline) + MIN_STAGE
                || uint256(inspectionDeadline) > block.timestamp + MAX_ORDER_LIFE
        ) revert InvalidDeadline();

        o.supplier = supplier;
        o.policyVersion = policyVersion;
        o.supplierVersion = s.version;
        o.amount = amount;
        o.authExpiry = authExpiry;
        o.confirmDeadline = confirmDeadline;
        o.shipDeadline = shipDeadline;
        o.inspectionDeadline = inspectionDeadline;
        o.termsHash = termsHash;
        o.state = OrderState.Authorized;
        emit OrderAuthorized(
            id, supplier, amount, termsHash, authExpiry, confirmDeadline, shipDeadline, inspectionDeadline
        );
    }

    /// @notice T2. The owner at any time; anyone once the authorization has expired.
    function revokeOrder(bytes32 id) external {
        Order storage o = _in(id, OrderState.Authorized);
        if (msg.sender != owner && block.timestamp < o.authExpiry) revert Unauthorized();
        o.state = OrderState.Revoked;
        emit OrderRevoked(id);
    }

    /// @notice T3. The executor chooses nothing but the id: supplier, amount and terms are those the owner authorized.
    function fundOrder(bytes32 id) external nonReentrant {
        if (msg.sender != executor) revert Unauthorized();
        bytes4 reason = _fundingBlocker(id);
        if (reason != bytes4(0)) {
            assembly ("memory-safe") {
                mstore(0, reason)
                revert(0, 4)
            }
        }
        Order storage o = _orders[id];
        uint256 amount = o.amount;
        (uint256 spentDay, uint256 spentPeriod) = _spent();
        _day = block.timestamp / DAY;
        _period = block.timestamp / PERIOD;
        _spentDay = spentDay + amount;
        _spentPeriod = spentPeriod + amount;
        freeBalance -= amount;
        lockedBalance += amount;
        o.state = OrderState.Funded;
        emit OrderFunded(id, o.supplier, o.amount);
        _requireSolvent();
    }

    // ---------------------------------------------------------------- order: supplier

    /// @notice T4
    function confirmOrder(bytes32 id) external {
        Order storage o = _in(id, OrderState.Funded);
        if (msg.sender != o.supplier) revert Unauthorized();
        if (block.timestamp >= o.confirmDeadline) revert DeadlinePassed();
        _advance(id, o, OrderState.Confirmed);
        emit OrderConfirmed(id);
    }

    /// @notice T5
    function rejectOrder(bytes32 id) external nonReentrant {
        Order storage o = _in(id, OrderState.Funded);
        if (msg.sender != o.supplier) revert Unauthorized();
        emit OrderRejected(id);
        _close(id, o, 0);
    }

    /// @notice T7. A statement of the supplier, not proof that the goods arrived.
    function markShipped(bytes32 id, bytes32 proofHash) external {
        Order storage o = _in(id, OrderState.Confirmed);
        if (msg.sender != o.supplier) revert Unauthorized();
        if (block.timestamp >= o.shipDeadline) revert DeadlinePassed();
        if (proofHash == bytes32(0)) revert InvalidHash();
        _advance(id, o, OrderState.Shipped);
        emit OrderShipped(id, proofHash);
    }

    // ---------------------------------------------------------------- order: ends

    /// @notice T6, T8. Anyone may call it; the money goes back to the free balance.
    function refundExpired(bytes32 id) external nonReentrant {
        Order storage o = _orders[id];
        uint256 deadline;
        if (o.state == OrderState.Funded) deadline = o.confirmDeadline;
        else if (o.state == OrderState.Confirmed) deadline = o.shipDeadline;
        else revert InvalidState();
        if (block.timestamp < deadline) revert DeadlineNotReached();
        _close(id, o, 0);
    }

    /// @notice T9. Pays the order's supplier in full.
    function acceptReceipt(bytes32 id) external onlyOwner nonReentrant {
        Order storage o = _in(id, OrderState.Shipped);
        if (block.timestamp >= o.inspectionDeadline) revert DeadlinePassed();
        _close(id, o, o.amount);
    }

    // ---------------------------------------------------------------- disputes

    /// @notice T10
    function openDispute(bytes32 id, bytes32 evidenceHash) external {
        Order storage o = _orders[id];
        uint256 deadline;
        if (o.state == OrderState.Confirmed) deadline = o.shipDeadline;
        else if (o.state == OrderState.Shipped) deadline = o.inspectionDeadline;
        else revert InvalidState();
        if (msg.sender != owner && msg.sender != o.supplier) revert Unauthorized();
        if (block.timestamp >= deadline) revert DeadlinePassed();
        if (evidenceHash == bytes32(0)) revert InvalidHash();
        _dispute(id, o, evidenceHash);
    }

    /// @notice T11. Inspection time over: a dispute, never an automatic payment.
    function escalateOverdue(bytes32 id) external {
        Order storage o = _in(id, OrderState.Shipped);
        if (block.timestamp < o.inspectionDeadline) revert DeadlineNotReached();
        _dispute(id, o, bytes32(0));
    }

    /// @notice T13. The resolver chooses one number; both destinations are fixed.
    function resolveDispute(bytes32 id, uint128 supplierAmount, bytes32 decisionHash) external nonReentrant {
        if (msg.sender != resolver) revert Unauthorized();
        Order storage o = _in(id, OrderState.Disputed);
        if (supplierAmount > o.amount) revert AmountOutOfRange();
        if (decisionHash == bytes32(0)) revert InvalidHash();
        emit DisputeResolved(id, supplierAmount, decisionHash);
        _close(id, o, supplierAmount);
    }

    // ---------------------------------------------------------------- agreements of both sides

    /// @notice T12, first half
    function proposeCancel(bytes32 id, uint64 expiry) external returns (uint64 nonce) {
        Order storage o = _orders[id];
        if (o.state != OrderState.Funded && o.state != OrderState.Confirmed && o.state != OrderState.Shipped) {
            revert InvalidState();
        }
        if (msg.sender != owner && msg.sender != o.supplier) revert Unauthorized();
        nonce = _propose(id, ProposalKind.Cancel, 0, expiry);
        emit CancelProposed(id, msg.sender, nonce, expiry);
    }

    /// @notice T12, second half: only the other side. The supplier never receives money this way.
    function acceptCancel(bytes32 id, uint64 nonce) external nonReentrant {
        Order storage o = _orders[id];
        if (o.state != OrderState.Funded && o.state != OrderState.Confirmed && o.state != OrderState.Shipped) {
            revert InvalidState();
        }
        Proposal memory p = _open(id, ProposalKind.Cancel, nonce);
        if (msg.sender != (p.proposer == owner ? o.supplier : owner)) revert Unauthorized();
        emit CancelAccepted(id, msg.sender, nonce);
        _close(id, o, 0);
    }

    /// @notice T14, first half: once the resolver had 7 days without deciding.
    function proposeSettlement(bytes32 id, uint128 supplierAmount, uint64 expiry)
        external
        onlyOwner
        returns (uint64 nonce)
    {
        Order storage o = _in(id, OrderState.Disputed);
        if (block.timestamp < o.disputedAt + RESOLVER_PERIOD) revert DeadlineNotReached();
        if (supplierAmount > o.amount) revert AmountOutOfRange();
        nonce = _propose(id, ProposalKind.Settlement, supplierAmount, expiry);
        emit SettlementProposed(id, nonce, supplierAmount, expiry);
    }

    /// @notice T14, second half. The amount is named again, so a swapped proposal is not accepted by mistake.
    function acceptSettlement(bytes32 id, uint64 nonce, uint128 supplierAmount) external nonReentrant {
        Order storage o = _in(id, OrderState.Disputed);
        if (msg.sender != o.supplier) revert Unauthorized();
        Proposal memory p = _open(id, ProposalKind.Settlement, nonce);
        if (p.supplierAmount != supplierAmount) revert ProposalMismatch();
        emit SettlementAccepted(id, nonce, supplierAmount);
        _close(id, o, supplierAmount);
    }

    // ---------------------------------------------------------------- views

    function getOrder(bytes32 id) external view returns (Order memory) {
        return _orders[id];
    }

    function getProposal(bytes32 id) external view returns (Proposal memory) {
        return _proposals[id];
    }

    function getPolicy()
        external
        view
        returns (Limits memory limits, uint64 version, bool isFrozen, address currentExecutor)
    {
        return (_limits, policyVersion, frozen, executor);
    }

    function getTreasury() external view returns (Treasury memory t) {
        (uint256 spentDay, uint256 spentPeriod) = _spent();
        return Treasury({
            free: freeBalance,
            locked: lockedBalance,
            spentToday: spentDay,
            spentPeriod: spentPeriod,
            day: block.timestamp / DAY,
            period: block.timestamp / PERIOD,
            balance: token.balanceOf(address(this))
        });
    }

    /// @return ok whether the executor could fund this order now
    /// @return reason selector of the error it would meet otherwise
    function canFund(bytes32 id) external view returns (bool ok, bytes4 reason) {
        reason = _fundingBlocker(id);
        if (reason == bytes4(0) && token.balanceOf(address(this)) < freeBalance + lockedBalance) {
            reason = Insolvent.selector;
        }
        ok = reason == bytes4(0);
    }

    // ---------------------------------------------------------------- internal

    /// @dev The one list of funding conditions, for `fundOrder` and `canFund`.
    function _fundingBlocker(bytes32 id) private view returns (bytes4) {
        Order storage o = _orders[id];
        if (o.state != OrderState.Authorized) return InvalidState.selector;
        if (frozen) return Frozen.selector;
        if (block.timestamp >= o.authExpiry) return DeadlinePassed.selector;
        Supplier memory s = suppliers[o.supplier];
        if (!s.allowed) return SupplierNotAllowed.selector;
        if (o.policyVersion != policyVersion || o.supplierVersion != s.version) return StaleAuthorization.selector;
        uint256 amount = o.amount;
        if (amount > freeBalance) return InsufficientAvailable.selector;
        Limits memory l = _limits;
        if (amount > l.maxOrder) return OrderCapExceeded.selector;
        (uint256 spentDay, uint256 spentPeriod) = _spent();
        if (spentDay + amount > l.maxDaily) return DailyCapExceeded.selector;
        if (spentPeriod + amount > l.maxPeriod) return PeriodCapExceeded.selector;
        if (lockedBalance + amount > l.maxLocked) return LockedCapExceeded.selector;
        return bytes4(0);
    }

    /// @dev Funded so far in the running UTC day and 30-day window. Never lowered by a refund.
    function _spent() private view returns (uint256 spentDay, uint256 spentPeriod) {
        spentDay = _day == block.timestamp / DAY ? _spentDay : 0;
        spentPeriod = _period == block.timestamp / PERIOD ? _spentPeriod : 0;
    }

    function _in(bytes32 id, OrderState expected) private view returns (Order storage o) {
        o = _orders[id];
        if (o.state != expected) revert InvalidState();
    }

    /// @dev Any change of state ends an open proposal.
    function _advance(bytes32 id, Order storage o, OrderState next) private {
        o.state = next;
        _endProposal(id);
    }

    function _dispute(bytes32 id, Order storage o, bytes32 evidenceHash) private {
        o.disputedAt = uint64(block.timestamp);
        _advance(id, o, OrderState.Disputed);
        emit DisputeOpened(id, msg.sender, evidenceHash);
    }

    /// @dev The only way an order with money ends. `supplierAmount` to the fixed supplier, the rest back to free.
    function _close(bytes32 id, Order storage o, uint128 supplierAmount) private {
        uint128 amount = o.amount;
        uint128 back = amount - supplierAmount;
        address supplier = o.supplier;
        o.released = supplierAmount;
        o.refunded = back;
        lockedBalance -= amount;
        freeBalance += back;
        if (back == 0) {
            _advance(id, o, OrderState.Settled);
            emit OrderSettled(id, supplier, amount);
        } else if (supplierAmount == 0) {
            _advance(id, o, OrderState.Refunded);
            emit OrderRefunded(id, amount);
        } else {
            _advance(id, o, OrderState.PartiallySettled);
            emit OrderPartiallySettled(id, supplier, supplierAmount, back);
        }
        if (supplierAmount != 0) _pay(supplier, supplierAmount);
    }

    function _propose(bytes32 id, ProposalKind kind, uint128 supplierAmount, uint64 expiry)
        private
        returns (uint64 nonce)
    {
        if (expiry <= block.timestamp || expiry > block.timestamp + MAX_PROPOSAL_LIFE) revert InvalidDeadline();
        Proposal storage p = _proposals[id];
        nonce = ++p.nonce;
        p.proposer = msg.sender;
        p.kind = kind;
        p.expiry = expiry;
        p.supplierAmount = supplierAmount;
    }

    function _open(bytes32 id, ProposalKind kind, uint64 nonce) private view returns (Proposal memory p) {
        p = _proposals[id];
        if (p.kind != kind || p.nonce != nonce) revert ProposalMismatch();
        if (block.timestamp >= p.expiry) revert ProposalExpired();
    }

    /// @dev The nonce stays, so an old proposal can never match again.
    function _endProposal(bytes32 id) private {
        Proposal storage p = _proposals[id];
        if (p.kind != ProposalKind.None) p.kind = ProposalKind.None;
    }

    function _pay(address to, uint256 amount) private {
        uint256 mine = token.balanceOf(address(this));
        uint256 theirs = token.balanceOf(to);
        token.safeTransfer(to, amount);
        if (token.balanceOf(address(this)) + amount != mine || token.balanceOf(to) != theirs + amount) {
            revert TransferMismatch();
        }
    }

    function _requireSolvent() private view {
        if (token.balanceOf(address(this)) < freeBalance + lockedBalance) revert Insolvent();
    }

    function _reserved(address a, address token_) private view returns (bool) {
        return a == address(this) || a == token_;
    }

    function _ordered(Limits memory l) private pure returns (bool) {
        return l.maxOrder > 0 && l.maxOrder <= l.maxDaily && l.maxDaily <= l.maxPeriod && l.maxLocked > 0;
    }
}
