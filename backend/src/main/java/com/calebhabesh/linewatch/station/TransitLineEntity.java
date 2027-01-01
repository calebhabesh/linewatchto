package com.calebhabesh.linewatch.station;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.BatchSize;

@Entity
@Table(name = "transit_lines")
// Loads the lines of many alerts in one query instead of one query per line. A join in the
// alert queries would save that query too, but can return the alerts in another order.
@BatchSize(size = 100)
public class TransitLineEntity {
    @Id
    private String id;
    private String number;
    private String name;
    private String color;
    @Column(name = "sort_order")
    private int sortOrder;

    protected TransitLineEntity() {}

    public TransitLineEntity(String id, String number, String name, String color, int sortOrder) {
        this.id = id;
        this.number = number;
        this.name = name;
        this.color = color;
        this.sortOrder = sortOrder;
    }

    public String getId() { return id; }
    public String getNumber() { return number; }
    public String getName() { return name; }
    public String getColor() { return color; }
    public int getSortOrder() { return sortOrder; }
}
