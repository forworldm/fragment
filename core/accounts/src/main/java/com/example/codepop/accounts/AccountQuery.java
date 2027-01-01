package com.example.codepop.accounts;

import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** Immutable search request; filters combine with AND. */
public final class AccountQuery {
    public enum TagMatch { ALL, ANY }
    public enum Sort { MANUAL, ISSUER, LABEL, NEWEST }

    private final Set<String> terms;
    private final GroupFilter group;
    private final Set<UUID> tagIds;
    private final TagMatch tagMatch;
    private final boolean pinnedOnly;
    private final Sort sort;

    private AccountQuery(Builder builder) {
        String text = SearchText.normalize(builder.keyword);
        terms = text.isEmpty() ? Collections.emptySet()
                : Collections.unmodifiableSet(new LinkedHashSet<>(Arrays.asList(text.split(" "))));
        group = Objects.requireNonNull(builder.group, "group");
        tagIds = ModelChecks.ids(builder.tagIds);
        tagMatch = Objects.requireNonNull(builder.tagMatch, "tagMatch");
        pinnedOnly = builder.pinnedOnly;
        sort = Objects.requireNonNull(builder.sort, "sort");
    }

    public static Builder builder() { return new Builder(); }
    public Set<String> getTerms() { return terms; }
    public GroupFilter getGroup() { return group; }
    public Set<UUID> getTagIds() { return tagIds; }
    public TagMatch getTagMatch() { return tagMatch; }
    public boolean isPinnedOnly() { return pinnedOnly; }
    public Sort getSort() { return sort; }

    @Override
    public boolean equals(Object other) {
        if (this == other) { return true; }
        if (!(other instanceof AccountQuery)) { return false; }
        AccountQuery that = (AccountQuery) other;
        return pinnedOnly == that.pinnedOnly && terms.equals(that.terms) && group.equals(that.group)
                && tagIds.equals(that.tagIds) && tagMatch == that.tagMatch && sort == that.sort;
    }

    @Override
    public int hashCode() { return Objects.hash(terms, group, tagIds, tagMatch, pinnedOnly, sort); }

    public static final class Builder {
        private String keyword = "";
        private GroupFilter group = GroupFilter.all();
        private Set<UUID> tagIds = Collections.emptySet();
        private TagMatch tagMatch = TagMatch.ALL;
        private boolean pinnedOnly;
        private Sort sort = Sort.MANUAL;

        private Builder() {
        }

        public Builder keyword(String keyword) { this.keyword = keyword; return this; }
        public Builder group(GroupFilter group) { this.group = group; return this; }
        public Builder tags(Collection<UUID> tagIds, TagMatch tagMatch) {
            this.tagIds = ModelChecks.ids(tagIds);
            this.tagMatch = tagMatch;
            return this;
        }
        public Builder pinnedOnly(boolean pinnedOnly) { this.pinnedOnly = pinnedOnly; return this; }
        public Builder sort(Sort sort) { this.sort = sort; return this; }
        public AccountQuery build() { return new AccountQuery(this); }
    }
}
