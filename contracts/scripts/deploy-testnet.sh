#!/usr/bin/env bash
# Deploys MerchantVaultFactory to Arc Testnet (chain 5042002). Without --broadcast it only simulates: nothing is sent.
#   bash contracts/scripts/deploy-testnet.sh                 simulation against the real network
#   bash contracts/scripts/deploy-testnet.sh --broadcast     the real deployment, after typing the word "deploy"
# The deployer's key stays in Foundry's encrypted keystore. Create it once, by yourself:
#   ~/.foundry/bin/cast wallet new ~/.foundry/keystores stockai-deployer
# and send it a little test USDC from https://faucet.circle.com (Arc Testnet): USDC pays the network fee there.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"
rpc="${ARC_RPC_URL:-https://rpc.testnet.arc.io}"
account="${DEPLOYER_ACCOUNT:-stockai-deployer}"
# The most this network fee can be: gas times this price. Tips on Arc Testnet move a lot (5 to 400 gwei on 2026-12-25);
# above the limit the transaction waits instead of paying more.
max_fee=200gwei
fees=(--with-gas-price "$max_fee" --priority-gas-price 100gwei)
stop() { echo "STOP: $1" >&2; exit 1; }
[ "$(cast chain-id --rpc-url "$rpc")" = 5042002 ] || stop "this is not Arc Testnet."
forge build --quiet
node scripts/export-abi.mjs --check
# the whole vault with Arc's own USDC, in one read-only call
forge build --quiet simulation && node scripts/simulate-arc.mjs >/dev/null || stop "the vault does not work with the USDC of this network (scripts/simulate-arc.mjs)."
address="$(cast wallet address --account "$account" ${DEPLOYER_PASSWORD_FILE:+--password-file "$DEPLOYER_PASSWORD_FILE"})" || stop "no key named $account in Foundry's keystore (see the top of this file)."
echo "Network:  Arc Testnet (5042002)"
echo "Deployer: $address"
echo "Balance:  $(cast from-wei "$(cast balance "$address" --rpc-url "$rpc")") USDC (for the network fee)"
if [ "${1:-}" != --broadcast ]; then
  forge script script/DeployFactory.s.sol --rpc-url "$rpc" --sender "$address" "${fees[@]}"
  echo "Simulation only. Nothing was sent."
  exit 0
fi
[ -z "$(git status --porcelain -- src)" ] || stop "contracts/src has changes that are not committed. The deployed code must be in Git."
printf 'This sends ONE real transaction to Arc Testnet. Type  deploy  to continue: '
read -r word
[ "$word" = deploy ] || stop "nothing was sent."
forge script script/DeployFactory.s.sol --rpc-url "$rpc" --account "$account" --sender "$address" ${DEPLOYER_PASSWORD_FILE:+--password-file "$DEPLOYER_PASSWORD_FILE"} "${fees[@]}" --broadcast --slow
node scripts/record-deployment.mjs
